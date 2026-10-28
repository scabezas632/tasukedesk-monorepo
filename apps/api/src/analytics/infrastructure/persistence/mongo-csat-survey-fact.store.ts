import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CsatSurveyFact, CsatSurveyFactStore, CsatSurveyFacts, CsatSurveyRating, CsatSurveySent, CsatSurveySource } from '../../application/ports/csat-survey-fact.store.js';
import type { CsatSurveyFactDoc } from './csat-survey-fact.schema.js';

const NO_RATING = { rating: null, ratedAt: null, reasonIds: [], ratingVersion: 0 } as const;

const binaryOrNull = (id: string | null): ReturnType<typeof toBinary> | null => (id === null ? null : toBinary(id));

/**
 * The facts an event carries go to `$set` (they never change once the survey is opened, so any event may write them again); the ones it left out
 * (schemaVersion 1) only get their null default when the row is created, so they never erase what an earlier event stored.
 */
const factsUpdate = (facts: CsatSurveyFacts): { readonly set: Record<string, unknown>; readonly onInsert: Record<string, unknown> } => {
  const set: Record<string, unknown> = {
    productId: toBinary(facts.productId),
    ticketId: toBinary(facts.ticketId),
    resolutionCycle: facts.resolutionCycle,
    assigneeId: binaryOrNull(facts.assigneeId),
  };
  const onInsert: Record<string, unknown> = {};
  const optional: Record<string, unknown> = {
    ownerTeamId: facts.ownerTeamId === undefined ? undefined : toBinary(facts.ownerTeamId),
    scale: facts.scale,
    source: facts.source,
    topicId: facts.topicId === undefined ? undefined : binaryOrNull(facts.topicId),
  };
  for (const [field, value] of Object.entries(optional)) {
    if (value === undefined) onInsert[field] = null;
    else set[field] = value;
  }
  return { set, onInsert };
};

const toFact = (doc: CsatSurveyFactDoc): CsatSurveyFact => ({
  surveyId: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  ticketId: fromBinary(doc.ticketId),
  resolutionCycle: doc.resolutionCycle,
  sentAt: doc.sentAt === null ? null : new Date(doc.sentAt),
  scale: doc.scale as SatisfactionScale | null,
  source: doc.source as CsatSurveySource | null,
  assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId),
  ownerTeamId: doc.ownerTeamId === null ? null : fromBinary(doc.ownerTeamId),
  topicId: doc.topicId === null ? null : fromBinary(doc.topicId),
  rating: doc.rating,
  ratedAt: doc.ratedAt === null ? null : new Date(doc.ratedAt),
  reasonIds: doc.reasonIds.map(fromBinary),
  ratingVersion: doc.ratingVersion,
});

/** The sent cohort in the store's filter (the tenant is added by the chokepoint), served by the `tenantId + productId + sentAt` index. */
export const sentCohortFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({
  productId: toBinary(productId),
  sentAt: { $gte: from, $lt: to },
});

/** `csat_survey_facts` (ADR-0089 §1). Every write is an upsert keyed by the survey id, so a redelivered or reordered event converges on the same row. */
export class MongoCsatSurveyFactStore implements CsatSurveyFactStore {
  constructor(private readonly facts: TenantScopedCollection<CsatSurveyFactDoc>) {}

  async recordSent(sent: CsatSurveySent): Promise<void> {
    const { set, onInsert } = factsUpdate(sent);
    await this.facts.updateOne({ _id: toBinary(sent.surveyId) }, { $set: { ...set, sentAt: sent.sentAt }, $setOnInsert: { ...onInsert, ...NO_RATING } }, { upsert: true });
  }

  async recordRating(rating: CsatSurveyRating): Promise<void> {
    const _id = toBinary(rating.surveyId);
    const { set, onInsert } = factsUpdate(rating);
    // The row first, so a rating that arrives before its sending is kept (sentAt stays null until the sending arrives)...
    await this.facts.updateOne({ _id }, { $set: set, $setOnInsert: { ...onInsert, sentAt: null, ...NO_RATING } }, { upsert: true });
    // ...then the rating, only over an older one: the last rating wins by survey version, whatever order they arrive in.
    await this.facts.updateOne(
      { _id, ratingVersion: { $lt: rating.version } },
      { $set: { rating: rating.rating, ratedAt: rating.ratedAt, reasonIds: rating.reasonIds.map(toBinary), ratingVersion: rating.version } },
    );
  }

  async listSentBetween(productId: string, from: Date, to: Date): Promise<readonly CsatSurveyFact[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    return (await this.facts.find(sentCohortFilter(product, from, to))).map(toFact);
  }
}
