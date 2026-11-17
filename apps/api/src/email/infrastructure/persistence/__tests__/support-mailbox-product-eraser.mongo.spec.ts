import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { supportMailboxProductEraser } from '../support-mailbox-product-eraser.js';

/** ADR-0115 §3: a deleted product takes its support mailboxes; the organization's default mailbox (no product) and other products' stay. */
describe('supportMailboxProductEraser (the mailboxes of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ReturnType<typeof supportMailboxProductEraser>;

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = supportMailboxProductEraser(scoped(looseModel(db.connection, 'support_mailboxes')));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.connection.collection('support_mailboxes').deleteMany({});
    await seedForProducts(db.connection, 'support_mailboxes', (productId) => ({ productId, isDefault: false }));
  });

  it('counts and erases the mailboxes of the product only, in its tenant only', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ mailboxes: 1 });
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, 'support_mailboxes')).toEqual(['kept', 'other-tenant']);
  });
});
