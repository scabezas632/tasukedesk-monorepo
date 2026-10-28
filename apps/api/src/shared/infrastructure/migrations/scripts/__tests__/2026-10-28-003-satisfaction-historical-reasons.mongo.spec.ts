import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { satisfactionHistoricalReasons } from '../2026-10-28-003-satisfaction-historical-reasons.js';

const TENANT = toBinary('00000000-0000-7000-8000-0000000000a1');
const OTHER_TENANT = toBinary('00000000-0000-7000-8000-0000000000a4');
const PRODUCT = toBinary('00000000-0000-7000-8000-0000000000a2');
const OTHER_PRODUCT = toBinary('00000000-0000-7000-8000-0000000000a3');
const reason = (n: number): Binary => toBinary(`00000000-0000-7000-8000-0000000003${n.toString(16).padStart(2, '0')}`);
const surveyId = (n: number): Binary => toBinary(`00000000-0000-7000-8000-0000000001${n.toString(16).padStart(2, '0')}`);
const at = (day: number): Date => new Date(Date.UTC(2026, 9, day));

const settings = (lowRatingReasons: readonly object[]) => ({
  enabled: true,
  delayHours: 24,
  frequencyCapDays: 0,
  scale: 'THUMBS',
  lowRatingReasons,
  lowRatingBellEnabled: false,
  template: null,
});

let surveyCount = 0;
const ratedSurvey = (product: Binary, ratedAt: Date, reasons: readonly { id: Binary; text: string }[], tenantId: Binary = TENANT) => {
  surveyCount += 1;
  return { _id: surveyId(surveyCount), tenantId, productId: product, rating: 0, ratedAt, reasonIds: reasons.map((r) => r.id), reasons };
};

interface ProductRow {
  _id: Binary;
  satisfactionSurvey?: { lowRatingReasons: { id: Binary; text: string; archived?: boolean }[] } | null;
}

/** ADR-0089 §2: a reason removed before archiving existed comes back archived, so the report can name every id a survey holds. */
describe('migration 2026-10-28-003-satisfaction-historical-reasons', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  const reasonsOf = async (product: Binary) => (await db.collection<ProductRow>('products').findOne({ _id: product }))?.satisfactionSurvey?.lowRatingReasons;
  const warnings: string[] = [];
  const log = { log: () => undefined, warn: (message: string) => warnings.push(message), error: () => undefined };

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    warnings.length = 0;
    await Promise.all(['products', 'satisfaction_surveys'].map((name) => db.collection(name).deleteMany({})));
  });

  it('is registered after the backfill of the CSAT projection', () => {
    expect(MIGRATIONS).toContain(satisfactionHistoricalReasons);
    expect(satisfactionHistoricalReasons.target).toBe('organization');
  });

  it('adds back, archived and with the latest text a survey captured, every reason the surveys name and the product lost; it changes nothing on a rerun', async () => {
    await db.collection('products').insertMany([
      { _id: PRODUCT, tenantId: TENANT, satisfactionSurvey: settings([{ id: reason(1), text: 'Slow' }]) },
      { _id: OTHER_PRODUCT, tenantId: TENANT, satisfactionSurvey: settings([]) },
    ] as never[]);
    await db.collection('satisfaction_surveys').insertMany([
      ratedSurvey(PRODUCT, at(10), [{ id: reason(1), text: 'Slow' }, { id: reason(2), text: 'Rude' }]),
      ratedSurvey(PRODUCT, at(12), [{ id: reason(2), text: 'Impolite' }]),
      ratedSurvey(PRODUCT, at(11), [{ id: reason(3), text: 'Wrong answer' }, { id: reason(2), text: 'Rude again' }]),
      ratedSurvey(OTHER_PRODUCT, at(11), []),
    ] as never[]);

    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT], log });
    const expected = [
      { id: reason(1), text: 'Slow' },
      { id: reason(2), text: 'Impolite', archived: true },
      { id: reason(3), text: 'Wrong answer', archived: true },
    ];
    expect(await reasonsOf(PRODUCT)).toEqual(expected);
    expect(await reasonsOf(OTHER_PRODUCT)).toEqual([]);

    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT], log });
    expect(await reasonsOf(PRODUCT)).toEqual(expected);
    expect(warnings).toEqual([]);
  });

  it('picks the text of the survey with the higher id when two surveys were rated at the same time, so every run restores the same text', async () => {
    await db.collection('products').insertOne({ _id: PRODUCT, tenantId: TENANT, satisfactionSurvey: settings([]) } as never);
    const older = ratedSurvey(PRODUCT, at(10), [{ id: reason(2), text: 'Rude' }]);
    const newer = ratedSurvey(PRODUCT, at(10), [{ id: reason(2), text: 'Impolite' }]);
    await db.collection('satisfaction_surveys').insertMany([older, newer] as never[]);

    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT], log });
    expect(await reasonsOf(PRODUCT)).toEqual([{ id: reason(2), text: 'Impolite', archived: true }]);
  });

  // ADR-0030: the surveys are read through the tenant of the product (and its tenantId + productId index), so one of another organization that happens to
  // hold the same product id never restores a reason.
  it('reads only the surveys of the product in its own organization', async () => {
    await db.collection('products').insertOne({ _id: PRODUCT, tenantId: TENANT, satisfactionSurvey: settings([]) } as never);
    await db.collection('satisfaction_surveys').insertMany([
      ratedSurvey(PRODUCT, at(10), [{ id: reason(2), text: 'Rude' }]),
      ratedSurvey(PRODUCT, at(11), [{ id: reason(4), text: 'Not ours' }], OTHER_TENANT),
    ] as never[]);

    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT, OTHER_TENANT], log });
    expect(await reasonsOf(PRODUCT)).toEqual([{ id: reason(2), text: 'Rude', archived: true }]);
  });

  it('keeps the list at 100 reasons: the extra ones are left out and only counted in the log, without ids or texts', async () => {
    const current = Array.from({ length: 99 }, (_, i) => ({ id: reason(100 + i), text: `Reason ${String(i)}` }));
    await db.collection('products').insertOne({ _id: PRODUCT, tenantId: TENANT, satisfactionSurvey: settings(current) } as never);
    await db.collection('satisfaction_surveys').insertOne(ratedSurvey(PRODUCT, at(10), [{ id: reason(2), text: 'Rude' }, { id: reason(1), text: 'Slow' }, { id: reason(3), text: 'Late' }]) as never);

    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT], log });
    const stored = (await reasonsOf(PRODUCT)) ?? [];
    expect(stored).toHaveLength(100);
    expect(stored[99]).toEqual({ id: reason(1), text: 'Slow', archived: true }); // the lowest id first: the outcome is the same on every run
    expect(warnings).toEqual(['satisfaction_historical_reasons_skipped products=1 reasons=2']);
  });

  it('leaves a product without survey settings and runs on a location without products', async () => {
    await satisfactionHistoricalReasons.up(db, { tenantIds: [] });
    await db.collection('products').insertOne({ _id: PRODUCT, tenantId: TENANT, satisfactionSurvey: null } as never);
    await db.collection('satisfaction_surveys').insertOne(ratedSurvey(PRODUCT, at(10), [{ id: reason(1), text: 'Slow' }]) as never);
    await satisfactionHistoricalReasons.up(db, { tenantIds: [TENANT] });
    expect((await db.collection<ProductRow>('products').findOne({ _id: PRODUCT }))?.satisfactionSurvey).toBeNull();
  });
});
