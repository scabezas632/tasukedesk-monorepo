import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { ERASED_PRODUCT, ERASURE_TARGET, KEPT_PRODUCT } from '../../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { satisfactionSurveyProductEraser } from '../satisfaction-survey-product-eraser.js';
import { SatisfactionSurveySchema } from '../satisfaction-survey.schema.js';
import type { SatisfactionSurveyDoc } from '../satisfaction-survey.schema.js';

/** ADR-0114 §3: a deleted product takes its surveys. Written and erased through the real schema, whose ids are cast as `Buffer`, like the repository's. */
describe('satisfactionSurveyProductEraser (the surveys of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ReturnType<typeof satisfactionSurveyProductEraser>;
  let model: Model<SatisfactionSurveyDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<SatisfactionSurveyDoc>('SatisfactionSurvey', SatisfactionSurveySchema);
    eraser = satisfactionSurveyProductEraser(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    const copies = [[TEST_TENANT_ID, ERASED_PRODUCT, 'a'], [TEST_TENANT_ID, KEPT_PRODUCT, 'b'], [OTHER_TENANT_ID, ERASED_PRODUCT, 'c']] as const;
    await model.bulkWrite(
      copies.map(([tenantId, productId, n]) => ({ insertOne: { document: { _id: toBinary(`00000000-0000-7000-8000-0000000000${n}1`), tenantId: toBinary(tenantId), productId: toBinary(productId), ticketId: toBinary(`00000000-0000-7000-8000-0000000000${n}2`), resolutionCycle: 1} as never } })),
      { skipValidation: true } as never,
    );
  });

  it('erases the surveys of the product only, in its tenant only', async () => {
    expect(await model.countDocuments({})).toBe(3);
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    const left = await model.find({}, { _id: 1 }).lean();
    expect(left.map((doc) => Buffer.from(doc._id.buffer).toString('hex').slice(-2)).sort()).toEqual(['b1', 'c1']); // the kept product's and the other tenant's
  });
});
