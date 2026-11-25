import { productsCustomFieldEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, contextOfCurrentTenant, scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { OrganizationCustomFieldPolicy } from '../../../application/organization-custom-field-administration.js';
import { PromoteCustomFieldToOrganization } from '../../../application/organization-custom-field-promotion.js';
import { TOPIC_TREE_ATTEMPTS } from '../../../application/retry-on-tree-conflict.js';
import { CustomFieldCatalog } from '../../../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../../../domain/custom-field-catalog.repository.js';
import { Product } from '../../../domain/product.js';
import { CustomFieldCatalogSchema } from '../custom-field-catalog.schema.js';
import type { CustomFieldCatalogDoc } from '../custom-field-catalog.schema.js';
import { MongoCustomFieldCatalogRepository } from '../mongo-custom-field-catalog.repository.js';
import { MongoOrganizationCustomFieldCatalogRepository } from '../mongo-organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldCatalogSchema } from '../organization-custom-field-catalog.schema.js';
import type { OrganizationCustomFieldCatalogDoc } from '../organization-custom-field-catalog.schema.js';

const tenantAdmin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/**
 * ADR-0120 §5, §6 on real MongoDB transactions: the organization catalog is written BEFORE the product catalog, so only a rollback of the whole unit of work keeps a conflict
 * on the product's save from leaving a promoted organization field behind; the in-memory fakes have no transaction to prove it.
 */
describe('PromoteCustomFieldToOrganization writes both catalogs in one transaction', () => {
  let db: TestDatabase;
  let productCatalogs: Model<CustomFieldCatalogDoc>;
  let organizationCatalogs: Model<OrganizationCustomFieldCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let catalogs: MongoCustomFieldCatalogRepository;
  let organizations: MongoOrganizationCustomFieldCatalogRepository;
  let products: InMemoryProductRepository;
  let unitOfWork: MongoTransactionRunner;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  let productId: string;
  let plan: string;

  beforeAll(async () => {
    db = await openTestDatabase();
    productCatalogs = db.connection.model<CustomFieldCatalogDoc>('CustomFieldCatalog', CustomFieldCatalogSchema);
    organizationCatalogs = db.connection.model<OrganizationCustomFieldCatalogDoc>('OrganizationCustomFieldCatalog', OrganizationCustomFieldCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([productCatalogs.init(), organizationCatalogs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsCustomFieldEventSchemas)) schemas.register(type, schema); // the real contracts
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    catalogs = new MongoCustomFieldCatalogRepository(scoped(productCatalogs), writer);
    organizations = new MongoOrganizationCustomFieldCatalogRepository(scoped(organizationCatalogs), writer);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([productCatalogs.deleteMany({}), organizationCatalogs.deleteMany({}), outbox.deleteMany({})]);
    const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } }));
    products = new InMemoryProductRepository();
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(product));
    productId = product.id;
    const catalog = expectOk(CustomFieldCatalog.open(productId));
    plan = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx));
    expectOk(await catalogs.save(catalog));
    await outbox.deleteMany({});
  });

  /** The real product catalog repository, except that its first `failures` saves answer a conflict with another admin; `saves` counts every call. */
  const conflictingProductSaves = (failures: number): CustomFieldCatalogRepository & { saves: number } => {
    let left = failures;
    const repository = {
      saves: 0,
      findByProduct: (id: string) => catalogs.findByProduct(id),
      findAdopting: (fieldId: string) => catalogs.findAdopting(fieldId),
      findWithAdoptedFields: () => catalogs.findWithAdoptedFields(),
      findWithOwnFieldKey: (key: string) => catalogs.findWithOwnFieldKey(key),
      save: (catalog: CustomFieldCatalog) => {
        repository.saves += 1;
        return left-- > 0 ? Promise.resolve(Err(new ConcurrencyError('CustomFieldCatalog', catalog.productId))) : catalogs.save(catalog);
      },
    };
    return repository;
  };
  const promoteWith = (productCatalogPort: CustomFieldCatalogRepository): PromoteCustomFieldToOrganization =>
    new PromoteCustomFieldToOrganization(organizations, products, productCatalogPort, new InMemoryTopicTreeRepository(), new OrganizationCustomFieldPolicy(), unitOfWork, contexts);
  const organizationFieldIds = async (): Promise<string[]> => (await organizations.currentDefinitions()).map((f) => f.id);
  const outboxTypes = async (): Promise<string[]> => (await outbox.find().lean()).map((r) => r.type);

  it('rolls the organization write back when the product save conflicts, then retries and promotes the field once', async () => {
    const port = conflictingProductSaves(1);
    expect(expectOk(await promoteWith(port).execute({ actor: tenantAdmin, productId, fieldId: plan }))).toEqual({ fieldId: plan });
    expect(port.saves).toBe(2);
    expect(await organizationFieldIds()).toEqual([plan]);
    expect((await organizationCatalogs.findOne().lean())?.version).toBe(1);
    expect((await productCatalogs.findOne().lean())?.version).toBe(2);
    expect(await outboxTypes()).toEqual(['products.organization-custom-field-promoted']);
  });

  it('answers a persistent conflict on the product save after the last attempt, leaving no promoted organization field and no event', async () => {
    const port = conflictingProductSaves(Number.POSITIVE_INFINITY);
    expectErr(await promoteWith(port).execute({ actor: tenantAdmin, productId, fieldId: plan }), ConcurrencyError);
    expect(port.saves).toBe(TOPIC_TREE_ATTEMPTS);
    expect(await organizationFieldIds()).toEqual([]);
    expect(await organizationCatalogs.countDocuments()).toBe(0);
    expect((await productCatalogs.findOne().lean())?.version).toBe(1);
    expect(await outboxTypes()).toEqual([]);
  });
});
