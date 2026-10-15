import { productsEventSchemas, productsStatusEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeProductOwnerGrant } from '../../../../../test/fakes/fake-products-ports.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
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
import { ProductOwnerUnavailableError } from '../../../domain/product.errors.js';
import type { WorkflowRepository } from '../../../domain/workflow.repository.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoStatusCatalogRepository } from '../mongo-status-catalog.repository.js';
import { MongoTeamRepository } from '../mongo-team.repository.js';
import { MongoWorkflowRepository } from '../mongo-workflow.repository.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { StatusCatalogSchema } from '../status-catalog.schema.js';
import type { StatusCatalogDoc } from '../status-catalog.schema.js';
import { TeamSchema } from '../team.schema.js';
import type { TeamDoc } from '../team.schema.js';
import { WorkflowSchema } from '../workflow.schema.js';
import type { WorkflowDoc } from '../workflow.schema.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** ADR-0020, ADR-0030: the product and its seeds (statuses, workflow, help desk) are one transaction, on real MongoDB transactions. */
describe('CreateProduct seeds statuses, workflow and help desk in the transaction of the product', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let catalogs: Model<StatusCatalogDoc>;
  let workflows: Model<WorkflowDoc>;
  let teams: Model<TeamDoc>;
  let owners: FakeProductOwnerGrant;
  let outbox: Model<OutboxDoc>;
  let workflowRepository: MongoWorkflowRepository;
  let create: (workflowsPort: WorkflowRepository) => CreateProduct;
  let directory: DirectoryModels;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    catalogs = db.connection.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema);
    workflows = db.connection.model<WorkflowDoc>('Workflow', WorkflowSchema);
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), catalogs.init(), workflows.init(), teams.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas })) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    workflowRepository = new MongoWorkflowRepository(scoped(workflows), writer);
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const teamRepository = new MongoTeamRepository(scoped(teams), writer);
    const built = await testDirectory(db);
    directory = built.models;
    create = (workflowsPort) =>
      new CreateProduct(new MongoProductRepository(scoped(products), writer, built.directory), new MongoStatusCatalogRepository(scoped(catalogs), writer), workflowsPort, teamRepository, owners, new ProductCreationPolicy(), unitOfWork, contexts);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    owners = new FakeProductOwnerGrant();
    await Promise.all([products.deleteMany({}), catalogs.deleteMany({}), workflows.deleteMany({}), teams.deleteMany({}), outbox.deleteMany({}), directory.products.deleteMany({})]);
  });
  /** The stored documents, the product's entry in the global directory last (ADR-0030 §3: written in the same transaction). */
  const counts = async () => [await products.countDocuments(), await catalogs.countDocuments(), await workflows.countDocuments(), await teams.countDocuments(), await outbox.countDocuments(), await directory.products.countDocuments()];

  it('commits the product, its catalog, its workflow, its help desk with the creator and their five events together', async () => {
    expectOk(await create(workflowRepository).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }));
    expect(await counts()).toEqual([1, 1, 1, 1, 5, 1]);
    expect((await outbox.find().lean()).map((r) => r.type).sort()).toEqual([
      'products.product-created',
      'products.status-catalog-seeded',
      'products.team-created',
      'products.team-member-added',
      'products.workflow-version-published',
    ]);
  });

  it('leaves nothing behind when the creator cannot become the owner of the product', async () => {
    owners.unavailable = true;
    expectErr(await create(workflowRepository).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }), ProductOwnerUnavailableError);
    expect(await counts()).toEqual([0, 0, 0, 0, 0, 0]);
  });

  /** The real repository, except for its `save`: the last write of the transaction. */
  const withSave = (save: WorkflowRepository['save']): WorkflowRepository => ({
    findCurrent: (id) => workflowRepository.findCurrent(id),
    findVersion: (id, number) => workflowRepository.findVersion(id, number),
    save,
  });

  it('leaves nothing behind when the last write refuses: no product, no catalog, no workflow, no team, no event, no directory entry', async () => {
    const refusing = withSave(() => Promise.resolve(Err(new ConcurrencyError('Workflow', 'x'))));
    expectErr(await create(refusing).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }), ConcurrencyError);
    expect(await counts()).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('leaves nothing behind when the last write throws, and the prefix can be used afterwards', async () => {
    const broken = withSave(() => Promise.reject(new Error('mongo went away')));
    await expect(create(broken).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' })).rejects.toThrow('mongo went away');
    expect(await counts()).toEqual([0, 0, 0, 0, 0, 0]);
    expectOk(await create(workflowRepository).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }));
    expect(await counts()).toEqual([1, 1, 1, 1, 5, 1]);
  });
});
