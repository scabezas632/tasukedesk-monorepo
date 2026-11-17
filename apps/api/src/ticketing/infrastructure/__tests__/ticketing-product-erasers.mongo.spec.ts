import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { copiesLeft, ERASED_PRODUCT, ERASURE_TARGET, KEPT_PRODUCT, looseModel, seedForProducts } from '../../../../test/support/product-erasure.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ZendeskImportProductEraser } from '../import/zendesk-import-product-eraser.js';
import { commonReplyProductEraser } from '../persistence/common-reply-product-eraser.js';
import { TicketProductUsageReader } from '../ticket-product-usage.reader.js';

/** ADR-0114 §3: what ticketing tells and erases of a deleted product: its tickets (which block it), its common replies and its brands in the Zendesk setup. */
describe('the ticketing side of deleting a product', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all(['tickets', 'common_replies', 'zendesk_import_setups'].map((name) => db.connection.collection(name).deleteMany({})));
  });

  it('counts the tickets of the product up to a limit, in any state, in its tenant only', async () => {
    const reader = new TicketProductUsageReader(scoped(looseModel(db.connection, 'tickets')) as never);
    expect(await inTenant(TEST_TENANT_ID, () => reader.countOfProduct(ERASED_PRODUCT, 5))).toBe(0);
    await seedForProducts(db.connection, 'tickets', (productId) => ({ productId, state: 'CLOSED' }));
    await seedForProducts(db.connection, 'tickets', (productId) => ({ productId, state: 'DISCARDED' }));
    await seedForProducts(db.connection, 'tickets', (productId) => ({ productId, state: 'OPEN' }));
    expect(await inTenant(TEST_TENANT_ID, () => reader.countOfProduct(ERASED_PRODUCT.toUpperCase(), 5))).toBe(3);
    expect(await inTenant(TEST_TENANT_ID, () => reader.countOfProduct(ERASED_PRODUCT, 2))).toBe(2);
    expect(await inTenant(TEST_TENANT_ID, () => reader.countOfProduct('not-an-id', 5))).toBe(0);
  });

  it('erases the common replies of the product only', async () => {
    await seedForProducts(db.connection, 'common_replies', (productId) => ({ productId }));
    await inTenant(TEST_TENANT_ID, () => commonReplyProductEraser(scoped(looseModel(db.connection, 'common_replies'))).erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, 'common_replies')).toEqual(['kept', 'other-tenant']);
  });

  it('drops the brands mapped to the product from the Zendesk setup of its tenant, at a new version, keeping the others', async () => {
    const brands = (...products: string[]) => products.map((productId, index) => ({ zendeskId: `z-${index}`, productId: toBinary(productId), mailboxAddress: 'help@example.com' }));
    const setup = (tenantId: string, seedCopy: string) => ({ _id: toBinary(tenantId), tenantId: toBinary(tenantId), version: 1, brands: brands(ERASED_PRODUCT, KEPT_PRODUCT), seedCopy });
    await db.connection.collection('zendesk_import_setups').insertMany([setup(TEST_TENANT_ID, 'erased'), setup(OTHER_TENANT_ID, 'other-tenant')] as never);
    await inTenant(TEST_TENANT_ID, () => new ZendeskImportProductEraser(scoped(looseModel(db.connection, 'zendesk_import_setups')) as never).erase(ERASURE_TARGET));
    const setups = await db.connection.collection('zendesk_import_setups').find({}).sort({ seedCopy: 1 }).toArray();
    expect(setups.map((doc): unknown[] => [doc['seedCopy'] as unknown, doc['version'] as unknown, (doc['brands'] as Array<{ productId: Binary }>).map((brand) => fromBinary(brand.productId))])).toEqual([
      ['erased', 2, [KEPT_PRODUCT]],
      ['other-tenant', 1, [ERASED_PRODUCT, KEPT_PRODUCT]],
    ]);
  });
});
