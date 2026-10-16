import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { CompanySlaAssignmentSchema } from '../company-sla-assignment.schema.js';
import type { CompanySlaAssignmentDoc } from '../company-sla-assignment.schema.js';
import { MongoCompanySlaAssignments } from '../mongo-company-sla-assignments.js';
import { companySlaAssignmentsContract, PRODUCT } from './company-sla-assignments.contract.js';

describe('MongoCompanySlaAssignments', () => {
  let db: TestDatabase;
  let rows: Model<CompanySlaAssignmentDoc>;
  let store: MongoCompanySlaAssignments;

  beforeAll(async () => {
    db = await openTestDatabase();
    rows = db.connection.model<CompanySlaAssignmentDoc>('CompanySlaAssignment', CompanySlaAssignmentSchema);
    await rows.init();
    store = new MongoCompanySlaAssignments(scoped(rows), new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await rows.deleteMany({});
  };

  companySlaAssignmentsContract(() => Promise.resolve({ store, reset }));

  it('stores ids as BSON UUIDs and nothing else besides the tenant', async () => {
    await reset();
    await store.assign(PRODUCT, '00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000d1');
    const raw = await rows.collection.findOne({});
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'companyId', 'policyId', 'productId', 'tenantId']);
    for (const key of ['_id', 'companyId', 'policyId', 'productId'] as const) expect((raw?.[key] as unknown as { sub_type: number }).sub_type, key).toBe(4);
  });

  it('serves the page of a product from its index, examining only the rows it answers', async () => {
    await reset();
    const policy = '00000000-0000-7000-8000-0000000000d1';
    const companies = Array.from({ length: 30 }, (_, i) => `00000000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`);
    for (const company of companies) await store.assign(PRODUCT, company, policy);
    for (const company of companies) await store.assign('00000000-0000-7000-8000-0000000000a2', company, policy);
    const raw = await rows.collection.findOne({ productId: toBinary(PRODUCT) });
    // The query `page` asks, with the tenant the chokepoint adds.
    const plan = (await rows.collection
      .find({ productId: toBinary(PRODUCT), policyId: { $in: [toBinary(policy)] }, tenantId: raw?.tenantId })
      .sort({ companyId: -1 })
      .limit(5)
      .explain('executionStats')) as unknown as { executionStats: { totalDocsExamined: number; nReturned: number } };
    expect(plan.executionStats.nReturned).toBe(5);
    expect(plan.executionStats.totalDocsExamined).toBe(5);
    expect((await store.page(PRODUCT, { policyIds: [policy], limit: 5 })).map((row) => row.companyId)).toEqual(companies.slice(-5).reverse());
  });
});
