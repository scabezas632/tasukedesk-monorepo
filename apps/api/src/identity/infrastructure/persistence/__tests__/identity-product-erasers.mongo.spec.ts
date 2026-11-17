import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, KEPT_PRODUCT, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { AgentProductRoles } from '../agent-product-roles.js';
import { ApiKeyProductEraser } from '../api-key-product-eraser.js';

const AGENTS = 'agents';
const KEYS = 'api_keys';

/** ADR-0115 §3: a deleted product's agents lose their role in it (and stay), and its keys go with their directory entries; never another product's or tenant's. */
describe('the identity erasers of a deleted product', () => {
  let db: TestDatabase;
  let roles: AgentProductRoles;
  let keys: ApiKeyProductEraser;
  let forgotten: string[][];

  beforeAll(async () => {
    db = await openTestDatabase();
    roles = new AgentProductRoles(scoped(looseModel(db.connection, AGENTS)) as never);
    keys = new ApiKeyProductEraser(scoped(looseModel(db.connection, KEYS)) as never, { forgetApiKeys: (hashes) => Promise.resolve(void forgotten.push([...hashes])) });
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    forgotten = [];
    await Promise.all([AGENTS, KEYS].map((name) => db.connection.collection(name).deleteMany({})));
    await seedForProducts(db.connection, KEYS, (productId) => ({ productId, secretHash: `hash-of-${fromBinary(productId)}` }));
    await seedForProducts(db.connection, AGENTS, (productId) => ({ version: 1, displayName: 'Ada', memberships: [{ productId, role: 'AGENT' }] }));
    await db.connection.collection(AGENTS).insertOne({
      _id: toBinary('00000000-0000-7000-8000-00000000a9a1'), tenantId: toBinary(TEST_TENANT_ID), version: 2, displayName: 'Grace', seedCopy: 'both',
      memberships: [{ productId: toBinary(ERASED_PRODUCT), role: 'PRODUCT_ADMIN' }, { productId: toBinary(KEPT_PRODUCT), role: 'AGENT' }],
    } as never);
  });

  it('lists the agents with a role in the product with their id and name only, in its tenant only', async () => {
    const listed = await inTenant(TEST_TENANT_ID, () => roles.listWithRole(ERASED_PRODUCT.toUpperCase()));
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([{ id: expect.any(String), name: 'Ada' }, { id: '00000000-0000-7000-8000-00000000a9a1', name: 'Grace' }]);
    expect(await inTenant(TEST_TENANT_ID, () => roles.listWithRole('not-an-id'))).toEqual([]);
  });

  it('takes the role in the product away from every agent of the tenant, at a new version, and keeps the agents', async () => {
    await inTenant(TEST_TENANT_ID, () => roles.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, AGENTS)).toEqual(['both', 'erased', 'kept', 'other-tenant'] as never);
    const productsOf = async (seedCopy: string): Promise<string[]> =>
      ((await db.connection.collection(AGENTS).findOne({ seedCopy }))?.['memberships'] as Array<{ productId: Binary }>).map((m) => fromBinary(m.productId));
    expect(await productsOf('erased')).toEqual([]);
    expect(await productsOf('both')).toEqual([KEPT_PRODUCT]);
    expect(await productsOf('other-tenant')).toEqual([ERASED_PRODUCT]);
    expect((await db.connection.collection(AGENTS).findOne({ seedCopy: 'both' }))?.['version']).toBe(3);
  });

  it('counts and erases the keys of the product, forgetting their directory entries by hash, in its tenant only', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => keys.count(ERASURE_TARGET))).toEqual({ apiKeys: 1 });
    await inTenant(TEST_TENANT_ID, () => keys.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, KEYS)).toEqual(['kept', 'other-tenant']);
    expect(forgotten).toEqual([[`hash-of-${ERASED_PRODUCT}`]]);
  });
});
