import { identityEventSchemas, productsEventSchemas, productsStatusEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID, contextOfCurrentTenant, scoped } from '../../../../test/support/tenant.js';
import { CreateProduct } from '../../../products/application/create-product.js';
import { ProductCreationPolicy } from '../../../products/application/product-creation.policy.js';
import type { TeamRepository } from '../../../products/domain/team.repository.js';
import { MongoProductRepository } from '../../../products/infrastructure/persistence/mongo-product.repository.js';
import { MongoStatusCatalogRepository } from '../../../products/infrastructure/persistence/mongo-status-catalog.repository.js';
import { MongoTeamRepository } from '../../../products/infrastructure/persistence/mongo-team.repository.js';
import { MongoWorkflowRepository } from '../../../products/infrastructure/persistence/mongo-workflow.repository.js';
import { ProductSchema } from '../../../products/infrastructure/persistence/product.schema.js';
import type { ProductDoc } from '../../../products/infrastructure/persistence/product.schema.js';
import { StatusCatalogSchema } from '../../../products/infrastructure/persistence/status-catalog.schema.js';
import type { StatusCatalogDoc } from '../../../products/infrastructure/persistence/status-catalog.schema.js';
import { TeamSchema } from '../../../products/infrastructure/persistence/team.schema.js';
import type { TeamDoc } from '../../../products/infrastructure/persistence/team.schema.js';
import { WorkflowSchema } from '../../../products/infrastructure/persistence/workflow.schema.js';
import type { WorkflowDoc } from '../../../products/infrastructure/persistence/workflow.schema.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { AgentProductOwnerGrant } from '../agent-product-owner-grant.js';
import { AgentSchema, tenantAdminGuardModel } from '../persistence/agent.schema.js';
import type { AgentDoc } from '../persistence/agent.schema.js';
import { MongoAgentRepository } from '../persistence/mongo-agent.repository.js';

/**
 * ADR-0030 section 4: the real `AgentProductOwnerGrant` (identity's agents collection and its outbox rows) joins the unit of work of
 * `CreateProduct`. A failure after the grant leaves no PRODUCT_ADMIN membership behind for a product that was never created.
 */
describe('AgentProductOwnerGrant in the transaction of CreateProduct, on real MongoDB transactions', () => {
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let products: Model<ProductDoc>;
  let catalogs: Model<StatusCatalogDoc>;
  let workflows: Model<WorkflowDoc>;
  let teams: Model<TeamDoc>;
  let outbox: Model<OutboxDoc>;
  let agentRepository: MongoAgentRepository;
  let teamRepository: MongoTeamRepository;
  let create: (teamsPort: TeamRepository, agentsPort?: AgentRepository) => CreateProduct;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeAll(async () => {
    db = await openTestDatabase();
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    catalogs = db.connection.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema);
    workflows = db.connection.model<WorkflowDoc>('Workflow', WorkflowSchema);
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), products.init(), catalogs.init(), workflows.init(), teams.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    const all = { ...identityEventSchemas, ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas };
    for (const [type, schema] of Object.entries(all)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const { directory } = await testDirectory(db);
    agentRepository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), writer, directory);
    teamRepository = new MongoTeamRepository(scoped(teams), writer);
    create = (teamsPort, agentsPort = agentRepository) =>
      new CreateProduct(
        new MongoProductRepository(scoped(products), writer, directory),
        new MongoStatusCatalogRepository(scoped(catalogs), writer),
        new MongoWorkflowRepository(scoped(workflows), writer),
        teamsPort,
        new AgentProductOwnerGrant(agentsPort),
        new ProductCreationPolicy(),
        unitOfWork,
        contexts,
      );
  });
  afterAll(async () => {
    await db.close();
  });

  let creator: ActorRef;
  beforeEach(async () => {
    await Promise.all([agents.deleteMany({}), products.deleteMany({}), catalogs.deleteMany({}), workflows.deleteMany({}), teams.deleteMany({}), outbox.deleteMany({})]);
    const system = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const agent = expectOk(Agent.register({ displayName: 'Grace Hopper', tenantAdmin: true }, system));
    expectOk(await agentRepository.save(agent));
    await outbox.deleteMany({}); // only what CreateProduct writes is under test
    creator = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: true, memberships: [], teamIds: [] };
  });

  const creatorDoc = async () => {
    const doc = await agents.findOne().lean();
    return { version: doc?.version, roles: (doc?.memberships ?? []).map((m) => m.role) };
  };
  const counts = async () => [await products.countDocuments(), await catalogs.countDocuments(), await workflows.countDocuments(), await teams.countDocuments(), await outbox.countDocuments()];

  /** The real team repository, except for its `save`: the write of CreateProduct that comes after the grant. */
  const withSave = (save: TeamRepository['save']): TeamRepository => Object.assign(Object.create(teamRepository) as TeamRepository, { save });

  it('commits the PRODUCT_ADMIN membership of the creator and its identity.product-role-granted event with the product', async () => {
    const before = await creatorDoc();
    expectOk(await create(teamRepository).execute({ actor: creator, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }));
    expect(await creatorDoc()).toEqual({ version: (before.version ?? 0) + 1, roles: ['PRODUCT_ADMIN'] });
    expect((await outbox.find().lean()).map((r) => r.type)).toContain('identity.product-role-granted');
  });

  it('leaves no membership behind when the write after the grant refuses', async () => {
    const before = await creatorDoc();
    const refusing = withSave(() => Promise.resolve(Err(new ConcurrencyError('Team', 'x'))));
    expectErr(await create(refusing).execute({ actor: creator, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }), ConcurrencyError);
    expect(await creatorDoc()).toEqual(before);
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it('leaves no membership behind when the write after the grant throws', async () => {
    const before = await creatorDoc();
    const broken = withSave(() => Promise.reject(new Error('mongo went away')));
    await expect(create(broken).execute({ actor: creator, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' })).rejects.toThrow('mongo went away');
    expect(await creatorDoc()).toEqual(before);
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  });

  /** The real repository, except that the first two callers meet after `findById`: both transactions read the creator before either writes it. */
  const meetingAfterRead = (): AgentRepository & { reads: () => number } => {
    let arrived = 0;
    let release: () => void = () => undefined;
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      findById: async (id) => {
        const found = await agentRepository.findById(id);
        arrived += 1;
        if (arrived >= 2) release();
        await open; // a retry finds it open and passes straight through
        return found;
      },
      countActiveTenantAdmins: () => agentRepository.countActiveTenantAdmins(),
      signInProvidersOfActiveTenantAdmins: () => agentRepository.signInProvidersOfActiveTenantAdmins(),
      lockTenantAdministration: () => agentRepository.lockTenantAdministration(),
      save: (agent) => agentRepository.save(agent),
      reads: () => arrived,
    };
  };

  // Two products created at once by the same admin both grant on the same agent document. The second write is a write conflict, a
  // TransientTransactionError: the driver re-runs that whole unit of work (a third read of the creator), so no ConcurrencyError reaches the caller.
  it('creates two products at once by the same admin, who owns both', async () => {
    const agentsPort = meetingAfterRead();
    const createProduct = create(teamRepository, agentsPort);
    const results = await Promise.all([
      createProduct.execute({ actor: creator, name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }),
      createProduct.execute({ actor: creator, name: 'Tasker', prefix: 'TSK', timeZone: 'America/Santiago' }),
    ]);
    const ids = results.map((r) => expectOk(r).productId);
    expect(agentsPort.reads()).toBeGreaterThan(2); // the two transactions overlapped, and one was re-run
    expect(await products.countDocuments()).toBe(2);
    expect(await teams.countDocuments()).toBe(2);
    const doc = await agents.findOne().lean();
    expect((doc?.memberships ?? []).map((m) => m.role)).toEqual(['PRODUCT_ADMIN', 'PRODUCT_ADMIN']);
    expect((doc?.memberships ?? []).map((m) => fromBinary(m.productId)).sort()).toEqual([...ids].sort());
  });
});
