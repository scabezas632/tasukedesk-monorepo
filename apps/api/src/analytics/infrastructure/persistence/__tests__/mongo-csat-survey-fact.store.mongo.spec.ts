import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { CSAT_SURVEY_FACTS_COLLECTION, CsatSurveyFactSchema } from '../csat-survey-fact.schema.js';
import type { CsatSurveyFactDoc } from '../csat-survey-fact.schema.js';
import { MongoCsatSurveyFactStore, sentCohortFilter } from '../mongo-csat-survey-fact.store.js';
import { csatSurveyFactStoreContract, FACT_PRODUCT, factSurvey, ratingFact, sentFact } from './csat-survey-fact.contract.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000008a2';

describe('MongoCsatSurveyFactStore', () => {
  let db: TestDatabase;
  let model: Model<CsatSurveyFactDoc>;
  let store: MongoCsatSurveyFactStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<CsatSurveyFactDoc>('CsatSurveyFact', CsatSurveyFactSchema);
    await model.init();
    store = new MongoCsatSurveyFactStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    csatSurveyFactStoreContract(() =>
      Promise.resolve({
        get store() { return store; },
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));

  it('is unique per ticket and resolution cycle in a tenant, and serves the sent cohort with tenantId + productId + sentAt', async () => {
    const indexes = await db.connection.collection(CSAT_SURVEY_FACTS_COLLECTION).indexes();
    expect(indexes.find((index) => JSON.stringify(index.key) === '{"tenantId":1,"ticketId":1,"resolutionCycle":1}')).toMatchObject({ unique: true });
    expect(indexes.some((index) => JSON.stringify(index.key) === '{"tenantId":1,"productId":1,"sentAt":1}')).toBe(true);
  });

  it('stores ids as BSON UUIDs and only ids, closed values, ratings and instants', async () => {
    await model.deleteMany({});
    await store.recordSent(sentFact(1));
    await store.recordRating(ratingFact(1, { rating: 0, reasonIds: [factSurvey(9)] }));
    const raw = await db.connection.collection(CSAT_SURVEY_FACTS_COLLECTION).findOne({ _id: toBinary(factSurvey(1)) } as never);
    for (const key of ['_id', 'tenantId', 'productId', 'ticketId', 'assigneeId', 'ownerTeamId', 'topicId']) expect([key, (raw?.[key] as { sub_type?: number } | undefined)?.sub_type]).toEqual([key, 4]);
    expect((raw?.['reasonIds'] as { sub_type?: number }[] | undefined)?.map((id) => id.sub_type)).toEqual([4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(
      ['_id', 'assigneeId', 'ownerTeamId', 'productId', 'ratedAt', 'rating', 'ratingVersion', 'reasonIds', 'resolutionCycle', 'scale', 'sentAt', 'source', 'tenantId', 'ticketId', 'topicId'].sort(),
    );
  });

  it('answers the cohort from the product sentAt index, never a collection scan', async () => {
    await model.deleteMany({});
    for (let n = 1; n <= 40; n += 1) await store.recordSent(sentFact(n, n % 2 === 0 ? { productId: OTHER_PRODUCT } : {}));
    const filter = { tenantId: toBinary(TEST_TENANT_ID), ...sentCohortFilter(FACT_PRODUCT, new Date('2026-10-20T12:00:00.000Z'), new Date('2026-10-21T12:00:00.000Z')) };
    const plan = JSON.stringify(await db.connection.collection(CSAT_SURVEY_FACTS_COLLECTION).find(filter as never).explain('queryPlanner'));
    expect(plan).not.toContain('COLLSCAN');
    expect(plan).toContain('tenantId_1_productId_1_sentAt_1');
  });
});
