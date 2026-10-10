import { productsEventSchemas, productsStatusEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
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
import { CreateProduct } from '../../../application/create-product.js';
import { ProductCreationPolicy } from '../../../application/product-creation.policy.js';
import type { WorkflowRepository } from '../../../domain/workflow.repository.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoStatusCatalogRepository } from '../mongo-status-catalog.repository.js';
import { MongoWorkflowRepository } from '../mongo-workflow.repository.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { StatusCatalogSchema } from '../status-catalog.schema.js';
import type { StatusCatalogDoc } from '../status-catalog.schema.js';
import { WorkflowSchema } from '../workflow.schema.js';
import type { WorkflowDoc } from '../workflow.schema.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** ADR-0020: the product and its seeds are one transaction, on real MongoDB transactions. */
describe('CreateProduct seeds statuses and workflow in the transaction of the product', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let catalogs: Model<StatusCatalogDoc>;
  let workflows: Model<WorkflowDoc>;
  let outbox: Model<OutboxDoc>;
  let workflowRepository: MongoWorkflowRepository;
  let create: (workflowsPort: WorkflowRepository) => CreateProduct;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    catalogs = db.connection.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema);
    workflows = db.connection.model<WorkflowDoc>('Workflow', WorkflowSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), catalogs.init(), workflows.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas })) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    workflowRepository = new MongoWorkflowRepository(scoped(workflows), writer);
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    create = (workflowsPort) => new CreateProduct(new MongoProductRepository(scoped(products), writer), new MongoStatusCatalogRepository(scoped(catalogs), writer), workflowsPort, new ProductCreationPolicy(), unitOfWork, contexts);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([products.deleteMany({}), catalogs.deleteMany({}), workflows.deleteMany({}), outbox.deleteMany({})]);
  });
  const counts = async () => [await products.countDocuments(), await catalogs.countDocuments(), await workflows.countDocuments(), await outbox.countDocuments()];

  it('commits the product, its catalog, its workflow and their three events together', async () => {
    expectOk(await create(workflowRepository).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU' }));
    expect(await counts()).toEqual([1, 1, 1, 3]);
    expect((await outbox.find().lean()).map((r) => r.type).sort()).toEqual(['products.product-created', 'products.status-catalog-seeded', 'products.workflow-version-published']);
  });

  /** The real repository, except for its `save`: the last write of the transaction. */
  const withSave = (save: WorkflowRepository['save']): WorkflowRepository => ({
    findCurrent: (id) => workflowRepository.findCurrent(id),
    findVersion: (id, number) => workflowRepository.findVersion(id, number),
    save,
  });

  it('leaves nothing behind when the last write refuses: no product, no catalog, no workflow, no event', async () => {
    const refusing = withSave(() => Promise.resolve(Err(new ConcurrencyError('Workflow', 'x'))));
    expectErr(await create(refusing).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU' }), ConcurrencyError);
    expect(await counts()).toEqual([0, 0, 0, 0]);
  });

  it('leaves nothing behind when the last write throws, and the prefix can be used afterwards', async () => {
    const broken = withSave(() => Promise.reject(new Error('mongo went away')));
    await expect(create(broken).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU' })).rejects.toThrow('mongo went away');
    expect(await counts()).toEqual([0, 0, 0, 0]);
    expectOk(await create(workflowRepository).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU' }));
    expect(await counts()).toEqual([1, 1, 1, 3]);
  });
});
