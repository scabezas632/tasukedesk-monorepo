import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { automationProductEraser } from '../automation-product-eraser.js';
import type { AutomationProductCollections } from '../automation-product-eraser.js';

const BY_PRODUCT = { rules: 'automation_rules', tombstones: 'automation_rule_tombstones', runs: 'automation_rule_runs', tallies: 'automation_ticket_tallies', timeRuleApplications: 'automation_time_rule_applications' } as const;
const ONE_PER_PRODUCT = { orders: 'automation_rule_orders', exampleSeeds: 'automation_example_seeds', noticeRuleSeeds: 'automation_notice_rule_seeds' } as const;

/** ADR-0115 §3: what a deleted product takes with it in the automations context, and nothing of another product or another tenant. */
describe('automationProductEraser (the automations data of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ReturnType<typeof automationProductEraser>;

  beforeAll(async () => {
    db = await openTestDatabase();
    const collections = Object.fromEntries(Object.entries({ ...BY_PRODUCT, ...ONE_PER_PRODUCT }).map(([key, name]) => [key, scoped(looseModel(db.connection, name))]));
    eraser = automationProductEraser(collections as unknown as AutomationProductCollections);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    for (const name of [...Object.values(BY_PRODUCT), ...Object.values(ONE_PER_PRODUCT)]) await db.connection.collection(name).deleteMany({});
    for (const name of Object.values(BY_PRODUCT)) await seedForProducts(db.connection, name, (productId) => ({ productId }));
    for (const name of Object.values(ONE_PER_PRODUCT)) await seedForProducts(db.connection, name, (productId) => ({ _id: productId }), { onePerProduct: true });
  });

  it('counts the rules of the product, in its tenant only', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ automationRules: 1 });
  });

  it('erases every automations document of the product, leaving the other product and the other tenant untouched', async () => {
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    for (const name of Object.values(BY_PRODUCT)) expect(await copiesLeft(db.connection, name)).toEqual(['kept', 'other-tenant']);
    for (const name of Object.values(ONE_PER_PRODUCT)) expect(await copiesLeft(db.connection, name)).toEqual(['kept']);
  });
});
