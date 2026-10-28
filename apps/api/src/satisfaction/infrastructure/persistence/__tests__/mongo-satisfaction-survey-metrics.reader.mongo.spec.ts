import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoSatisfactionSurveyMetricsReader, metricsWindowFilter } from '../mongo-satisfaction-survey-metrics.reader.js';
import { SatisfactionSurveySchema } from '../satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from '../satisfaction-survey.schema.js';

const PRODUCT = '00000000-0000-7000-8000-000000000101';
const OTHER_PRODUCT = '00000000-0000-7000-8000-000000000102';
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-11-01T00:00:00.000Z');

let sequence = 0;
const survey = (overrides: Partial<Record<keyof SatisfactionSurveyDoc, unknown>> & { product?: string; tenant?: string }) => {
  sequence += 1;
  const { product = PRODUCT, tenant = TEST_TENANT_ID, ...rest } = overrides;
  const suffix = sequence.toString(16).padStart(12, '0');
  return {
    _id: toBinary(`00000000-0000-7000-8000-${suffix}`),
    tenantId: toBinary(tenant),
    version: 1,
    ticketId: toBinary(`00000000-0000-7000-9000-${suffix}`),
    productId: toBinary(product),
    contactId: toBinary('00000000-0000-7000-8000-0000000000c1'),
    resolutionCycle: 1,
    source: 'EMAIL',
    scale: 'ONE_TO_FIVE',
    assigneeId: null,
    ownerTeamId: toBinary('00000000-0000-7000-8000-0000000000d1'),
    sentAt: null,
    expiresAt: null,
    rating: null,
    reasonIds: [],
    reasons: [],
    ratedAt: null,
    pii: { comment: null },
    ...rest,
  };
};

describe('MongoSatisfactionSurveyMetricsReader', () => {
  let db: TestDatabase;
  let surveys: Model<SatisfactionSurveyDoc>;
  let reader: MongoSatisfactionSurveyMetricsReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    surveys = db.connection.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema);
    await surveys.init();
    reader = new MongoSatisfactionSurveyMetricsReader(scoped(surveys));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await surveys.deleteMany({});
  });

  it('reads the surveys of the product sent in [from, to) whatever their rating date, and nothing else', async () => {
    const inside = new Date('2026-10-10T00:00:00.000Z');
    const before = new Date('2026-09-20T00:00:00.000Z');
    const after = new Date('2026-11-05T00:00:00.000Z');
    await surveys.collection.insertMany([
      survey({ sentAt: inside }),
      survey({ sentAt: inside, ratedAt: after, rating: 4 }),
      survey({ sentAt: before, ratedAt: inside, rating: 4 }),
      survey({ sentAt: FROM }),
      survey({ sentAt: TO }),
      survey({ sentAt: null }),
      survey({ product: OTHER_PRODUCT, sentAt: inside, ratedAt: inside, rating: 1 }),
      survey({ tenant: OTHER_TENANT_ID, sentAt: inside }),
    ]);

    const rows = await reader.listRowsForProduct(PRODUCT, FROM, TO);

    expect(rows.map((row) => [row.sentAt?.toISOString() ?? null, row.ratedAt?.toISOString() ?? null]).sort()).toEqual(
      [
        [inside.toISOString(), null],
        [inside.toISOString(), after.toISOString()],
        [FROM.toISOString(), null],
      ].sort(),
    );
    expect(rows.every((row) => row.productId === PRODUCT)).toBe(true);
  });

  it('answers the window from the product sentAt index, never a collection scan', async () => {
    const docs = Array.from({ length: 200 }, (_, i) =>
      survey({ product: i % 2 === 0 ? PRODUCT : OTHER_PRODUCT, sentAt: new Date(Date.UTC(2026, 6, 1) + i * 86_400_000) }),
    );
    await surveys.collection.insertMany(docs);
    const filter = { tenantId: toBinary(TEST_TENANT_ID), ...metricsWindowFilter(PRODUCT, FROM, TO) };
    const plan = JSON.stringify(await surveys.collection.find(filter).explain('queryPlanner'));
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).toContain('tenantId_1_productId_1_sentAt_1');
  });
});
