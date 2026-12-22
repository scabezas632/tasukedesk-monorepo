import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SignatureFileStore } from '../../../application/ports/signature-file.store.js';
import type { WidgetLogoStore } from '../../../application/ports/widget-logos.js';
import { ProductsProductEraser } from '../products-product-eraser.js';
import type { ProductsOwnCollections } from '../products-product-eraser.js';

const BY_PRODUCT = { teams: 'teams', workflows: 'workflows', companySlaAssignments: 'company_sla_policies', companyTags: 'company_tags', signatureAttachments: 'product_signature_attachments' } as const;
const ONE_PER_PRODUCT = { statusCatalogs: 'status_catalogs', topicTrees: 'topic_trees', customFieldCatalogs: 'custom_field_catalogs', tagCatalogs: 'tag_catalogs', canvasLayouts: 'workflow_canvas_layouts', products: 'products' } as const;

/** ADR-0115 §3: what a deleted product takes with it in the products context, and nothing of another product or another tenant. */
describe('ProductsProductEraser (the products data of a deleted product)', () => {
  let db: TestDatabase;
  let eraser: ProductsProductEraser;
  let deleted: string[];
  const widgetLogos = { delete: (_: unknown, ref: string) => Promise.resolve(void deleted.push(`logo:${ref}`)) } as unknown as WidgetLogoStore;
  const signatureFiles = { delete: (_: unknown, id: string) => Promise.resolve(void deleted.push(`signature:${id}`)) } as unknown as SignatureFileStore;
  const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

  beforeAll(async () => {
    db = await openTestDatabase();
    const docs = Object.fromEntries(Object.entries({ ...BY_PRODUCT, ...ONE_PER_PRODUCT }).map(([key, name]) => [key, scoped(looseModel(db.connection, name))]));
    eraser = new ProductsProductEraser(docs as unknown as ProductsOwnCollections, { widgetLogos, signatureFiles, logger });
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    deleted = [];
    for (const name of [...Object.values(BY_PRODUCT), ...Object.values(ONE_PER_PRODUCT)]) await db.connection.collection(name).deleteMany({});
    for (const name of Object.values(BY_PRODUCT)) await seedForProducts(db.connection, name, (productId) => ({ productId }));
    const one = (name: string, make: (productId: Binary) => Record<string, unknown>) => seedForProducts(db.connection, name, (productId) => ({ _id: productId, ...make(productId) }), { onePerProduct: true });
    await one('status_catalogs', () => ({ statuses: [{}, {}, {}] }));
    await one('topic_trees', () => ({ topics: [{}, {}] }));
    await one('tag_catalogs', () => ({ tags: [{}] }));
    await one('custom_field_catalogs', () => ({ fields: [{}] }));
    await one('workflow_canvas_layouts', () => ({}));
    await one('products', () => ({ slaPolicies: { policies: [{}, {}] }, brand: { logo: { light: 'logo-1' } }, widget: null, publicPages: { logo: { light: 'logo-2' } }, widgetAppearance: { logo: { light: 'logo-1', dark: 'logo-1' } } }));
  });

  it('counts each kind of the product, in its tenant only, the logo the dark palette repeats once', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ teams: 1, statuses: 3, topics: 2, tags: 1, workflowVersions: 1, slaPolicies: 2, signatureFiles: 1, widgetLogos: 2 });
  });

  it('erases its collections but the product document (its repository removes it), leaving the other product and tenant, and deletes the bytes only after', async () => {
    const signature = await db.connection.collection('product_signature_attachments').findOne({ seedCopy: 'erased' });
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    for (const name of Object.values(BY_PRODUCT)) expect(await copiesLeft(db.connection, name)).toEqual(['kept', 'other-tenant']);
    for (const name of Object.values(ONE_PER_PRODUCT).filter((name) => name !== 'products')) expect(await copiesLeft(db.connection, name)).toEqual(['kept']);
    expect(await copiesLeft(db.connection, 'products')).toEqual(['erased', 'kept']);
    expect(deleted).toEqual([]);
    await after();
    expect(deleted).toEqual(['logo:logo-1', 'logo:logo-2', `signature:${fromBinary(signature?.['_id'] as unknown as Binary)}`]);
  });
});
