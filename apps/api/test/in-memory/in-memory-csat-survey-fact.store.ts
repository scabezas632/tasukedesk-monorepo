import type { CsatSurveyFact, CsatSurveyFactStore, CsatSurveyFacts, CsatSurveyRating, CsatSurveySent } from '../../src/analytics/application/ports/csat-survey-fact.store.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const EMPTY = { sentAt: null, rating: null, ratedAt: null, reasonIds: [], ratingVersion: 0 } as const;

/** The facts the event carries over what the row has: a fact the event left out (schemaVersion 1) keeps the stored value. */
const merged = (current: CsatSurveyFact | undefined, facts: CsatSurveyFacts): CsatSurveyFact => ({
  ...EMPTY,
  ownerTeamId: null,
  scale: null,
  source: null,
  topicId: null,
  ...current,
  surveyId: facts.surveyId,
  productId: facts.productId,
  ticketId: facts.ticketId,
  resolutionCycle: facts.resolutionCycle,
  assigneeId: facts.assigneeId,
  ...(facts.ownerTeamId === undefined ? {} : { ownerTeamId: facts.ownerTeamId }),
  ...(facts.scale === undefined ? {} : { scale: facts.scale }),
  ...(facts.source === undefined ? {} : { source: facts.source }),
  ...(facts.topicId === undefined ? {} : { topicId: facts.topicId }),
});

/** Same contract as `MongoCsatSurveyFactStore`: one row per survey, per tenant. */
export class InMemoryCsatSurveyFactStore implements CsatSurveyFactStore {
  private readonly rows = new TenantRows<CsatSurveyFact>();

  /** What the projection wrote, for a test to read. */
  get facts(): readonly CsatSurveyFact[] {
    return this.rows.values();
  }

  recordSent(sent: CsatSurveySent): Promise<void> {
    this.rows.set(sent.surveyId, { ...merged(this.rows.get(sent.surveyId), sent), sentAt: sent.sentAt });
    return Promise.resolve();
  }

  recordRating(rating: CsatSurveyRating): Promise<void> {
    const row = merged(this.rows.get(rating.surveyId), rating);
    const newer = rating.version > row.ratingVersion;
    this.rows.set(rating.surveyId, newer ? { ...row, rating: rating.rating, ratedAt: rating.ratedAt, reasonIds: [...rating.reasonIds], ratingVersion: rating.version } : row);
    return Promise.resolve();
  }

  listSentBetween(productId: string, from: Date, to: Date): Promise<readonly CsatSurveyFact[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return Promise.resolve([]);
    return Promise.resolve(this.rows.values().filter((row) => row.productId === product && row.sentAt !== null && row.sentAt >= from && row.sentAt < to));
  }
}
