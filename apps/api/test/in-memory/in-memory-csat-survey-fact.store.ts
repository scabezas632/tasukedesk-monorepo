import type {
  CsatBreakdownDimension,
  CsatSurveyFact,
  CsatSurveyFactStore,
  CsatSurveyFacts,
  CsatSurveyRating,
  CsatSurveySent,
  CsatSurveyTally,
} from '../../src/analytics/application/ports/csat-survey-fact.store.js';
import type { ReportEntryFilter } from '../../src/analytics/application/ports/report-entry-filter.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const KEY_OF: Readonly<Record<CsatBreakdownDimension, (row: CsatSurveyFact) => string | null>> = {
  assignee: (row) => row.assigneeId,
  ownerTeam: (row) => row.ownerTeamId,
  topic: (row) => row.topicId,
  channel: (row) => row.source,
};

const EMPTY = { sentAt: null, rating: null, ratedAt: null, reasonIds: [], ratingVersion: 0 } as const;

/** The facts the event carries over what the row has: a fact the event left out (schemaVersion 1) keeps the stored value. */
const merged = (current: CsatSurveyFact | undefined, facts: CsatSurveyFacts): CsatSurveyFact => ({
  ...EMPTY,
  ownerTeamId: null,
  scale: null,
  source: null,
  topicId: null,
  groupId: null,
  aliasId: null,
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
  ...(facts.groupId === undefined ? {} : { groupId: facts.groupId }),
  ...(facts.aliasId === undefined ? {} : { aliasId: facts.aliasId }),
});

/** ADR-0116 §15: the row entered through the filter's group and/or alias; an id that is not canonical matches nothing. */
const matches = (row: CsatSurveyFact, filter: ReportEntryFilter): boolean =>
  (filter.groupId === undefined || (canonicalUuid(filter.groupId) !== undefined && row.groupId === canonicalUuid(filter.groupId))) &&
  (filter.aliasId === undefined || (canonicalUuid(filter.aliasId) !== undefined && row.aliasId === canonicalUuid(filter.aliasId)));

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

  listSentBetween(productId: string, from: Date, to: Date, filter: ReportEntryFilter = {}): Promise<readonly CsatSurveyFact[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return Promise.resolve([]);
    return Promise.resolve(this.rows.values().filter((row) => row.productId === product && row.sentAt !== null && row.sentAt >= from && row.sentAt < to && matches(row, filter)));
  }

  async tallySentBetween(productId: string, from: Date, to: Date, dimension: CsatBreakdownDimension, filter: ReportEntryFilter = {}): Promise<readonly CsatSurveyTally[]> {
    const tallies = new Map<string, CsatSurveyTally>();
    for (const row of await this.listSentBetween(productId, from, to, filter)) {
      const tally = { key: KEY_OF[dimension](row), scale: row.scale, rating: row.ratedAt === null ? null : row.rating, count: 1 };
      const id = JSON.stringify([tally.key, tally.scale, tally.rating]);
      const known = tallies.get(id);
      tallies.set(id, known === undefined ? tally : { ...known, count: known.count + 1 });
    }
    return [...tallies.values()];
  }
}
