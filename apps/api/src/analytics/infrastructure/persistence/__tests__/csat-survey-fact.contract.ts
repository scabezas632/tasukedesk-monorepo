import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CsatSurveyFact, CsatSurveyFactStore, CsatSurveyFacts, CsatSurveyRating, CsatSurveySent, CsatSurveyTally } from '../../../application/ports/csat-survey-fact.store.js';

const hex = (n: number): string => n.toString(16).padStart(2, '0');
export const factSurvey = (n: number): string => `00000000-0000-7000-8000-0000000006${hex(n)}`;
const ticket = (n: number): string => `00000000-0000-7000-8000-0000000007${hex(n)}`;
export const FACT_PRODUCT = '00000000-0000-7000-8000-0000000008a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000008a2';
const TEAM = '00000000-0000-7000-8000-0000000008b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000008b2';
const AGENT = '00000000-0000-7000-8000-0000000008c1';
const TOPIC = '00000000-0000-7000-8000-0000000008d1';
const REASON = '00000000-0000-7000-8000-0000000008e1';
const GROUP = '00000000-0000-7000-8000-0000000008f1';
const OTHER_GROUP = '00000000-0000-7000-8000-0000000008f2';
const ALIAS = '00000000-0000-7000-8000-0000000008f3';
const OTHER_ALIAS = '00000000-0000-7000-8000-0000000008f4';
const AT = new Date('2026-10-20T10:00:00.000Z');
const hours = (n: number): Date => new Date(AT.getTime() + n * 3_600_000);

const facts = (n: number, overrides: Partial<CsatSurveyFacts> = {}): CsatSurveyFacts => ({
  surveyId: factSurvey(n),
  productId: FACT_PRODUCT,
  ticketId: ticket(n),
  resolutionCycle: 1,
  assigneeId: AGENT,
  ownerTeamId: TEAM,
  scale: 'THUMBS',
  source: 'EMAIL',
  topicId: TOPIC,
  groupId: null,
  aliasId: null,
  ...overrides,
});
export const sentFact = (n: number, overrides: Partial<CsatSurveySent> = {}): CsatSurveySent => ({ ...facts(n), sentAt: hours(n), ...overrides });
export const ratingFact = (n: number, overrides: Partial<CsatSurveyRating> = {}): CsatSurveyRating => ({
  ...facts(n),
  rating: 1,
  ratedAt: hours(n + 1),
  reasonIds: [],
  version: 3,
  ...overrides,
});

const row = (n: number, overrides: Partial<CsatSurveyFact> = {}): CsatSurveyFact => ({
  surveyId: factSurvey(n),
  productId: FACT_PRODUCT,
  ticketId: ticket(n),
  resolutionCycle: 1,
  sentAt: hours(n),
  scale: 'THUMBS',
  source: 'EMAIL',
  assigneeId: AGENT,
  ownerTeamId: TEAM,
  topicId: TOPIC,
  groupId: null,
  aliasId: null,
  rating: null,
  ratedAt: null,
  reasonIds: [],
  ratingVersion: 0,
  ...overrides,
});

/** The same suite for the in-memory store and the Mongo one (tdd-workflow): what the projection handler and the metrics query rely on. */
export function csatSurveyFactStoreContract(make: () => Promise<{ readonly store: CsatSurveyFactStore; readonly reset: () => Promise<void> }>): void {
  let store: CsatSurveyFactStore;
  const all = () => store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100));

  beforeEach(async () => {
    const made = await make();
    await made.reset();
    store = made.store;
  });

  it('stores a sent survey with its facts and no rating', async () => {
    await store.recordSent(sentFact(1));
    expect(await all()).toEqual([row(1)]);
  });

  it('reads the sent cohort of the product in [from, to): sent at `from` counts, sent at `to` does not, another product never', async () => {
    await store.recordSent(sentFact(1));
    await store.recordSent(sentFact(2));
    await store.recordSent(sentFact(3));
    await store.recordSent(sentFact(4, { productId: OTHER_PRODUCT }));
    const cohort = await store.listSentBetween(FACT_PRODUCT, hours(1), hours(3));
    expect(cohort.map((fact) => fact.surveyId).sort()).toEqual([factSurvey(1), factSurvey(2)]);
    expect(await store.listSentBetween('not-an-id', hours(-100), hours(100))).toEqual([]);
  });

  it('applies a rating to a sent survey; the same event again changes nothing', async () => {
    await store.recordSent(sentFact(1));
    await store.recordRating(ratingFact(1, { rating: 0, reasonIds: [REASON] }));
    await store.recordRating(ratingFact(1, { rating: 0, reasonIds: [REASON] }));
    expect(await all()).toEqual([row(1, { rating: 0, ratedAt: hours(2), reasonIds: [REASON], ratingVersion: 3 })]);
  });

  it('keeps a rating that arrives before its sending, and the sending does not erase it', async () => {
    await store.recordRating(ratingFact(1, { rating: 0, reasonIds: [REASON] }));
    expect(await all()).toEqual([]); // not in a cohort until it is known to be sent
    await store.recordSent(sentFact(1));
    expect(await all()).toEqual([row(1, { rating: 0, ratedAt: hours(2), reasonIds: [REASON], ratingVersion: 3 })]);
  });

  it('lets the last rating win by survey version, whatever order the ratings arrive in', async () => {
    await store.recordSent(sentFact(1));
    await store.recordRating(ratingFact(1, { rating: 1, ratedAt: hours(5), version: 5 }));
    await store.recordRating(ratingFact(1, { rating: 0, ratedAt: hours(3), reasonIds: [REASON], version: 4 })); // older, late
    expect(await all()).toEqual([row(1, { rating: 1, ratedAt: hours(5), ratingVersion: 5 })]);
    await store.recordRating(ratingFact(1, { rating: 0, ratedAt: hours(6), reasonIds: [REASON], version: 6 }));
    expect(await all()).toEqual([row(1, { rating: 0, ratedAt: hours(6), reasonIds: [REASON], ratingVersion: 6 })]);
  });

  it('keeps the facts it has when an event of schemaVersion 1 does not carry them, and fills them from one that does', async () => {
    const v1 = { ownerTeamId: undefined, scale: undefined, source: undefined, topicId: undefined, groupId: undefined, aliasId: undefined } as const;
    await store.recordRating(ratingFact(1, v1));
    await store.recordSent(sentFact(1, v1));
    expect(await all()).toEqual([row(1, { ownerTeamId: null, scale: null, source: null, topicId: null, rating: 1, ratedAt: hours(2), ratingVersion: 3 })]);

    await store.recordSent(sentFact(2));
    await store.recordRating(ratingFact(2, { ...v1, version: 4 }));
    await store.recordSent(sentFact(2, v1));
    expect((await all()).find((fact) => fact.surveyId === factSurvey(2))).toEqual(row(2, { rating: 1, ratedAt: hours(3), ratingVersion: 4 }));

    await store.recordRating(ratingFact(1, { version: 2 })); // stale rating, but its facts are the survey's: they fill the gaps
    expect((await all()).find((fact) => fact.surveyId === factSurvey(1))).toEqual(row(1, { rating: 1, ratedAt: hours(2), ratingVersion: 3 }));
  });

  it('stores a survey without an assignee or a topic', async () => {
    await store.recordSent(sentFact(1, { assigneeId: null, topicId: null }));
    expect(await all()).toEqual([row(1, { assigneeId: null, topicId: null })]);
  });

  describe('the group and the alias the ticket entered through (ADR-0116 §15)', () => {
    const seedEntries = async (): Promise<void> => {
      await store.recordSent(sentFact(1, { groupId: GROUP, aliasId: ALIAS }));
      await store.recordSent(sentFact(2, { groupId: GROUP, aliasId: OTHER_ALIAS }));
      await store.recordSent(sentFact(3, { groupId: OTHER_GROUP, aliasId: OTHER_ALIAS }));
      await store.recordSent(sentFact(4));
    };
    const ids = (facts: readonly CsatSurveyFact[]): string[] => facts.map((fact) => fact.surveyId).sort();

    it('stores them, and a rating that does not carry them keeps them', async () => {
      await store.recordSent(sentFact(1, { groupId: GROUP, aliasId: ALIAS }));
      await store.recordRating(ratingFact(1, { groupId: undefined, aliasId: undefined }));
      expect(await all()).toEqual([row(1, { groupId: GROUP, aliasId: ALIAS, rating: 1, ratedAt: hours(2), ratingVersion: 3 })]);
    });

    it('keeps them from a rating that arrives before its sending', async () => {
      await store.recordRating(ratingFact(1, { groupId: GROUP, aliasId: ALIAS }));
      await store.recordSent(sentFact(1, { groupId: undefined, aliasId: undefined }));
      expect(await all()).toEqual([row(1, { groupId: GROUP, aliasId: ALIAS, rating: 1, ratedAt: hours(2), ratingVersion: 3 })]);
    });

    it('reads only the cohort of the group, of the alias, or of both together', async () => {
      await seedEntries();
      expect(ids(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), { groupId: GROUP }))).toEqual([factSurvey(1), factSurvey(2)]);
      expect(ids(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), { aliasId: OTHER_ALIAS }))).toEqual([factSurvey(2), factSurvey(3)]);
      expect(ids(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), { groupId: OTHER_GROUP, aliasId: OTHER_ALIAS }))).toEqual([factSurvey(3)]);
      expect(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), { groupId: OTHER_GROUP, aliasId: ALIAS })).toEqual([]);
      expect(ids(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), {}))).toHaveLength(4);
      expect(await store.listSentBetween(FACT_PRODUCT, hours(-100), hours(100), { groupId: 'not-an-id' })).toEqual([]);
    });

    it('tallies only the cohort of the filter', async () => {
      await seedEntries();
      expect(await store.tallySentBetween(FACT_PRODUCT, hours(-100), hours(100), 'channel', { groupId: GROUP })).toEqual([{ key: 'EMAIL', scale: 'THUMBS', rating: null, count: 2 }]);
      expect(await store.tallySentBetween(FACT_PRODUCT, hours(-100), hours(100), 'channel', { aliasId: ALIAS })).toEqual([{ key: 'EMAIL', scale: 'THUMBS', rating: null, count: 1 }]);
      expect(await store.tallySentBetween(FACT_PRODUCT, hours(-100), hours(100), 'channel', { aliasId: 'not-an-id' })).toEqual([]);
    });
  });

  describe('tallies of the sent cohort by dimension (the breakdown)', () => {
    // The store answers in no particular order: compare in code-unit order of key, scale and rating, the null key last.
    const order = (t: CsatSurveyTally): string => `${t.key ?? '~'}:${t.scale ?? '~'}:${String(t.rating ?? '~')}`;
    const sorted = (tallies: readonly CsatSurveyTally[]): CsatSurveyTally[] => [...tallies].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
    const seed = async (): Promise<void> => {
      await store.recordSent(sentFact(1));
      await store.recordRating(ratingFact(1, { rating: 1 }));
      await store.recordSent(sentFact(2, { ownerTeamId: OTHER_TEAM, source: 'WEB', assigneeId: null, topicId: null }));
      await store.recordRating(ratingFact(2, { ownerTeamId: OTHER_TEAM, source: 'WEB', assigneeId: null, topicId: null, rating: 0, reasonIds: [REASON] }));
      await store.recordSent(sentFact(3));
      await store.recordSent(sentFact(4, { productId: OTHER_PRODUCT }));
      await store.recordRating(ratingFact(4, { productId: OTHER_PRODUCT, rating: 1 }));
      const v1 = { ownerTeamId: undefined, scale: undefined, source: undefined, topicId: undefined } as const;
      await store.recordSent(sentFact(5, v1));
      await store.recordSent(sentFact(6)); // sent at `to`: outside
    };
    const tally = (dimension: Parameters<CsatSurveyFactStore['tallySentBetween']>[3]) => store.tallySentBetween(FACT_PRODUCT, hours(1), hours(6), dimension);

    it('counts the surveys sent in [from, to) of the product by assignee and rating, the ones without an assignee keyed null', async () => {
      await seed();
      expect(sorted(await tally('assignee'))).toEqual([
        { key: AGENT, scale: 'THUMBS', rating: 1, count: 1 },
        { key: AGENT, scale: 'THUMBS', rating: null, count: 1 },
        { key: AGENT, scale: null, rating: null, count: 1 },
        { key: null, scale: 'THUMBS', rating: 0, count: 1 },
      ]);
    });

    it('counts by owner team, topic and channel, a fact the row never got keyed null', async () => {
      await seed();
      expect(sorted(await tally('ownerTeam'))).toEqual([
        { key: TEAM, scale: 'THUMBS', rating: 1, count: 1 },
        { key: TEAM, scale: 'THUMBS', rating: null, count: 1 },
        { key: OTHER_TEAM, scale: 'THUMBS', rating: 0, count: 1 },
        { key: null, scale: null, rating: null, count: 1 },
      ]);
      expect(sorted(await tally('topic')).map(({ key, count }) => [key, count])).toEqual([
        [TOPIC, 1],
        [TOPIC, 1],
        [null, 1],
        [null, 1],
      ]);
      expect(sorted(await tally('channel'))).toEqual([
        { key: 'EMAIL', scale: 'THUMBS', rating: 1, count: 1 },
        { key: 'EMAIL', scale: 'THUMBS', rating: null, count: 1 },
        { key: 'WEB', scale: 'THUMBS', rating: 0, count: 1 },
        { key: null, scale: null, rating: null, count: 1 },
      ]);
    });

    it('adds up the surveys that share a key and a rating, and answers nothing for an empty period or a product that is not an id', async () => {
      await store.recordSent(sentFact(1));
      await store.recordSent(sentFact(2));
      expect(await tally('channel')).toEqual([{ key: 'EMAIL', scale: 'THUMBS', rating: null, count: 2 }]);
      expect(await store.tallySentBetween(FACT_PRODUCT, hours(10), hours(20), 'channel')).toEqual([]);
      expect(await store.tallySentBetween('not-an-id', hours(-100), hours(100), 'channel')).toEqual([]);
    });

    it('tallies only the tenant of the context', async () => {
      await store.recordSent(sentFact(1));
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await tally('assignee')).toEqual([]);
      });
    });
  });

  it('keeps the rows of each tenant apart', async () => {
    await store.recordSent(sentFact(1));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await all()).toEqual([]);
      await store.recordSent(sentFact(2)); // survey ids are unique across tenants (ADR-0030 §3)
      expect((await all()).map((fact) => fact.surveyId)).toEqual([factSurvey(2)]);
    });
    expect(await all()).toEqual([row(1)]);
  });
}
