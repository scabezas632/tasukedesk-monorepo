import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type {
  CsatBreakdownDimension,
  CsatSurveyFact,
  CsatSurveyFactStore,
  CsatSurveyFacts,
  CsatSurveyRating,
  CsatSurveySent,
  CsatSurveySource,
  CsatSurveyTally,
} from '../../application/ports/csat-survey-fact.store.js';
import type { ReportEntryFilter } from '../../application/ports/report-entry-filter.js';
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
    groupId: facts.groupId === undefined ? undefined : binaryOrNull(facts.groupId),
    aliasId: facts.aliasId === undefined ? undefined : binaryOrNull(facts.aliasId),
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
  groupId: doc.groupId === null || doc.groupId === undefined ? null : fromBinary(doc.groupId),
  aliasId: doc.aliasId === null || doc.aliasId === undefined ? null : fromBinary(doc.aliasId),
  rating: doc.rating,
  ratedAt: doc.ratedAt === null ? null : new Date(doc.ratedAt),
  reasonIds: doc.reasonIds.map(fromBinary),
  ratingVersion: doc.ratingVersion,
});

/**
 * The sent cohort in the store's filter (the tenant is added by the chokepoint), served by the `tenantId + productId + sentAt` index; the group and the alias
 * (ADR-0116 §15) narrow the rows the index finds, which a row stored before groups never matches. The ids are canonical (the caller checked them).
 */
export const sentCohortFilter = (productId: string, from: Date, to: Date, filter: ReportEntryFilter = {}): Record<string, unknown> => ({
  productId: toBinary(productId),
  sentAt: { $gte: from, $lt: to },
  ...(filter.groupId === undefined ? {} : { groupId: toBinary(filter.groupId) }),
  ...(filter.aliasId === undefined ? {} : { aliasId: toBinary(filter.aliasId) }),
});

/** The filter with canonical ids, or undefined when one of them is not an id (it matches nothing). */
const canonicalFilter = (filter: ReportEntryFilter): ReportEntryFilter | undefined => {
  const groupId = filter.groupId === undefined ? undefined : canonicalUuid(filter.groupId);
  const aliasId = filter.aliasId === undefined ? undefined : canonicalUuid(filter.aliasId);
  if ((filter.groupId !== undefined && groupId === undefined) || (filter.aliasId !== undefined && aliasId === undefined)) return undefined;
  return { ...(groupId === undefined ? {} : { groupId }), ...(aliasId === undefined ? {} : { aliasId }) };
};

/** The field of a row that holds the key of each dimension of the breakdown. */
const DIMENSION_FIELD = { assignee: 'assigneeId', ownerTeam: 'ownerTeamId', topic: 'topicId', channel: 'source' } as const satisfies Record<CsatBreakdownDimension, keyof CsatSurveyFactDoc>;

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

  async listSentBetween(productId: string, from: Date, to: Date, filter: ReportEntryFilter = {}): Promise<readonly CsatSurveyFact[]> {
    const product = canonicalUuid(productId);
    const entry = canonicalFilter(filter);
    if (product === undefined || entry === undefined) return [];
    return (await this.facts.find(sentCohortFilter(product, from, to, entry))).map(toFact);
  }

  /**
   * The chokepoint offers no aggregation pipeline (a stage could read past the tenant's filter), so the cohort is read through its cursor (`each`, the sum over many of
   * ADR-0072 §10) with the index of the cohort and only the four fields a tally needs; one row at a time, adding into one counter per key and rating.
   */
  async tallySentBetween(productId: string, from: Date, to: Date, dimension: CsatBreakdownDimension, filter: ReportEntryFilter = {}): Promise<readonly CsatSurveyTally[]> {
    const product = canonicalUuid(productId);
    const entry = canonicalFilter(filter);
    if (product === undefined || entry === undefined) return [];
    const field = DIMENSION_FIELD[dimension];
    const tallies = new Map<string, CsatSurveyTally>();
    await this.facts.driver.each(sentCohortFilter(product, from, to, entry), { projection: { _id: 0, [field]: 1, scale: 1, rating: 1, ratedAt: 1 } }, (doc) => {
      const raw = doc[field];
      const key = raw === null || raw === undefined ? null : typeof raw === 'string' ? raw : fromBinary(raw);
      const rating = doc.ratedAt === null || doc.ratedAt === undefined ? null : (doc.rating ?? null);
      const scale = (doc.scale ?? null) as SatisfactionScale | null;
      const id = JSON.stringify([key, scale, rating]);
      const known = tallies.get(id);
      tallies.set(id, { key, scale, rating, count: (known?.count ?? 0) + 1 });
    });
    return [...tallies.values()];
  }
}
