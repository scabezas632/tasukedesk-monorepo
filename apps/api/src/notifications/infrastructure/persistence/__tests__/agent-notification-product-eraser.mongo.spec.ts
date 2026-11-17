import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { agentNotificationProductEraser } from '../agent-notification-product-eraser.js';

/** ADR-0115 §3: a deleted product takes the agents' notifications about it, and nothing else. */
describe('agentNotificationProductEraser (the notifications about a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ReturnType<typeof agentNotificationProductEraser>;

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = agentNotificationProductEraser(scoped(looseModel(db.connection, 'agent_notifications')));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('agent_notifications').deleteMany({});
    await seedForProducts(db.connection, 'agent_notifications', (productId) => ({ productId }));
  });

  it('erases the notifications about the product only, in its tenant only, counting none', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({});
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, 'agent_notifications')).toEqual(['kept', 'other-tenant']);
  });
});
