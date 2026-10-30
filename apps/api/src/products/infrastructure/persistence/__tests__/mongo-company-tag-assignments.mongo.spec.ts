import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { CompanyTagAssignmentSchema } from '../company-tag-assignment.schema.js';
import type { CompanyTagAssignmentDoc } from '../company-tag-assignment.schema.js';
import { MongoCompanyTagAssignments } from '../mongo-company-tag-assignments.js';
import { companyTagAssignmentsContract, PRODUCT } from './company-tag-assignments.contract.js';

describe('MongoCompanyTagAssignments', () => {
  let db: TestDatabase;
  let rows: Model<CompanyTagAssignmentDoc>;
  let store: MongoCompanyTagAssignments;

  beforeAll(async () => {
    db = await openTestDatabase();
    rows = db.connection.model<CompanyTagAssignmentDoc>('CompanyTagAssignment', CompanyTagAssignmentSchema);
    await rows.init();
    store = new MongoCompanyTagAssignments(scoped(rows), new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await rows.deleteMany({});
  };

  companyTagAssignmentsContract(() => Promise.resolve({ store, reset }));

  it('stores ids as BSON UUIDs and nothing else besides the tenant', async () => {
    await reset();
    await store.assign(PRODUCT, '00000000-0000-7000-8000-0000000000c1', ['00000000-0000-7000-8000-0000000000d1']);
    const raw = await rows.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'companyId', 'productId', 'tagIds', 'tenantId']);
    for (const key of ['_id', 'companyId', 'productId'] as const) expect((raw?.[key] as unknown as { sub_type: number }).sub_type, key).toBe(4);
    expect((raw?.tagIds as unknown as { sub_type: number }[])[0]?.sub_type).toBe(4);
  });

  it('serves the page of a product from its index, examining only the rows it answers', async () => {
    await reset();
    const tag = '00000000-0000-7000-8000-0000000000d1';
    const companies = Array.from({ length: 30 }, (_, i) => `00000000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`);
    for (const company of companies) await store.assign(PRODUCT, company, [tag]);
    for (const company of companies) await store.assign('00000000-0000-7000-8000-0000000000a2', company, [tag]);
    const raw = await rows.collection.findOne({ productId: toBinary(PRODUCT) });
    // The query `page` asks, with the tenant the chokepoint adds.
    const plan = (await rows.collection
      .find({ productId: toBinary(PRODUCT), tenantId: raw?.tenantId })
      .sort({ companyId: -1 })
      .limit(5)
      .explain('executionStats')) as unknown as { executionStats: { totalDocsExamined: number; nReturned: number } };
    expect(plan.executionStats.nReturned).toBe(5);
    expect(plan.executionStats.totalDocsExamined).toBe(5);
    expect((await store.page(PRODUCT, { limit: 5 })).map((row) => row.companyId)).toEqual(companies.slice(-5).reverse());
  });
});
