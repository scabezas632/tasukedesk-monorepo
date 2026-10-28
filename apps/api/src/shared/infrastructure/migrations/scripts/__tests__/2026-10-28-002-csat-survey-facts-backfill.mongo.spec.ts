import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { csatSurveyFactsBackfill } from '../2026-10-28-002-csat-survey-facts-backfill.js';

const TENANT = toBinary('00000000-0000-7000-8000-0000000000a1');
const PRODUCT = toBinary('00000000-0000-7000-8000-0000000000a2');
const TEAM = toBinary('00000000-0000-7000-8000-0000000000a3');
const AGENT = toBinary('00000000-0000-7000-8000-0000000000a4');
const CONTACT = toBinary('00000000-0000-7000-8000-0000000000a5');
const REASON = toBinary('00000000-0000-7000-8000-0000000000a6');
const TOPIC = toBinary('00000000-0000-7000-8000-0000000000a7');
const id = (n: number): Binary => toBinary(`00000000-0000-7000-8000-0000000001${n.toString(16).padStart(2, '0')}`);
const ticket = (n: number): Binary => toBinary(`00000000-0000-7000-8000-0000000002${n.toString(16).padStart(2, '0')}`);
const SENT_AT = new Date('2026-10-20T10:00:00.000Z');
const RATED_AT = new Date('2026-10-20T12:00:00.000Z');

/** A survey as satisfaction stores it (frozen: the fields this migration reads), with the comment it must never copy. */
const survey = (n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  _id: id(n),
  tenantId: TENANT,
  version: 2,
  ticketId: ticket(n),
  productId: PRODUCT,
  contactId: CONTACT,
  resolutionCycle: 1,
  source: 'EMAIL',
  scale: 'THUMBS',
  assigneeId: AGENT,
  ownerTeamId: TEAM,
  sentAt: SENT_AT,
  expiresAt: new Date('2026-11-03T10:00:00.000Z'),
  rating: null,
  reasonIds: [],
  reasons: [],
  ratedAt: null,
  pii: { comment: null },
  ...overrides,
});

const fact = (n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  _id: id(n),
  tenantId: TENANT,
  productId: PRODUCT,
  ticketId: ticket(n),
  resolutionCycle: 1,
  sentAt: SENT_AT,
  scale: 'THUMBS',
  source: 'EMAIL',
  assigneeId: AGENT,
  ownerTeamId: TEAM,
  topicId: null,
  rating: null,
  ratedAt: null,
  reasonIds: [],
  ratingVersion: 0,
  ...overrides,
});

/** ADR-0089 §1: the one time the stored surveys are read; afterwards the projection is fed only by events. */
describe('migration 2026-10-28-002-csat-survey-facts-backfill', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  const facts = () => db.collection('csat_survey_facts').find({}, { sort: { _id: 1 } }).toArray();

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all(['satisfaction_surveys', 'csat_survey_facts'].map((name) => db.collection(name).deleteMany({})));
  });

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(csatSurveyFactsBackfill);
    expect(csatSurveyFactsBackfill.target).toBe('organization');
  });

  it('seeds one fact per sent survey, with its last rating and never its comment; an unsent survey is not a fact', async () => {
    await db.collection('satisfaction_surveys').insertMany([
      survey(1),
      survey(2, { version: 4, rating: 0, ratedAt: RATED_AT, reasonIds: [REASON], reasons: [{ id: REASON, text: 'Slow' }], pii: { comment: 'secret' }, topicId: TOPIC, scale: 'ONE_TO_FIVE', source: 'WEB' }),
      survey(3, { sentAt: null, version: 1 }),
      survey(4, { assigneeId: null }),
    ]);
    await csatSurveyFactsBackfill.up(db, { tenantIds: [TENANT] });
    expect(await facts()).toEqual([
      fact(1),
      fact(2, { rating: 0, ratedAt: RATED_AT, reasonIds: [REASON], ratingVersion: 4, topicId: TOPIC, scale: 'ONE_TO_FIVE', source: 'WEB' }),
      fact(4, { assigneeId: null }),
    ]);
  });

  it('is idempotent and never regresses a rating the live projection already stored', async () => {
    await db.collection('satisfaction_surveys').insertMany([survey(1, { version: 3, rating: 1, ratedAt: RATED_AT }), survey(2, { version: 3, rating: 1, ratedAt: RATED_AT })]);
    const later = new Date('2026-10-21T12:00:00.000Z');
    // The handler already projected a newer rating of survey 1 (a rating after the copy of the store this migration reads).
    await db.collection('csat_survey_facts').insertOne(fact(1, { rating: 0, ratedAt: later, reasonIds: [REASON], ratingVersion: 5 }));
    await csatSurveyFactsBackfill.up(db, { tenantIds: [TENANT] });
    await csatSurveyFactsBackfill.up(db, { tenantIds: [TENANT] });
    expect(await facts()).toEqual([fact(1, { rating: 0, ratedAt: later, reasonIds: [REASON], ratingVersion: 5 }), fact(2, { rating: 1, ratedAt: RATED_AT, ratingVersion: 3 })]);
  });

  it('fills the facts a schemaVersion 1 event left null on a row the live projection created', async () => {
    await db.collection('satisfaction_surveys').insertOne(survey(1, { version: 3, rating: 1, ratedAt: RATED_AT }));
    await db.collection('csat_survey_facts').insertOne(fact(1, { sentAt: null, scale: null, source: null, ownerTeamId: null, rating: 1, ratedAt: RATED_AT, ratingVersion: 3 }));
    await csatSurveyFactsBackfill.up(db, { tenantIds: [TENANT] });
    expect(await facts()).toEqual([fact(1, { rating: 1, ratedAt: RATED_AT, ratingVersion: 3 })]);
  });

  it('pages through every survey and runs on a location without surveys', async () => {
    await csatSurveyFactsBackfill.up(db, { tenantIds: [] });
    expect(await facts()).toEqual([]);
    await db.collection('satisfaction_surveys').insertMany(Array.from({ length: 7 }, (_, i) => survey(i + 1)));
    await csatSurveyFactsBackfill.up(db, { tenantIds: [TENANT] }, 3);
    expect(await facts()).toHaveLength(7);
  });

  it('skips a survey without a tenant (the earlier migration could not find one)', async () => {
    const orphan = survey(1);
    delete orphan['tenantId'];
    await db.collection('satisfaction_surveys').insertOne(orphan);
    await csatSurveyFactsBackfill.up(db, { tenantIds: [] });
    expect(await facts()).toEqual([]);
  });
});
