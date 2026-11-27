import { linearEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { FakeLinearAuthorizer, FakeLinearSecrets, InMemoryLinearConnectionAttemptStore } from '../../../../../test/fakes/in-memory-linear.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None } from '../../../../shared/kernel/result.js';
import { LinearWorkspaceTakenError } from '../../../domain/linear.errors.js';
import type { LinearConnectionRepository } from '../../../domain/linear-connection.repository.js';
import { CompleteLinearConnection, DisconnectLinear, StartLinearConnection } from '../../../application/linear-connection.js';
import type { LinearConnectionDeps } from '../../../application/linear-connection.js';
import type { LinearWorkspaceTenants } from '../../../application/ports/linear-workspace-tenants.js';
import { LinearConnectionSchema } from '../linear-connection.schema.js';
import type { LinearConnectionDoc } from '../linear-connection.schema.js';
import { MongoLinearConnectionRepository } from '../mongo-linear-connection.repository.js';
import { LINEAR_WORKSPACE_TENANT_MODEL, LINEAR_WORKSPACE_TENANTS_COLLECTION, LinearWorkspaceTenantSchema, MongoLinearWorkspaceTenants } from '../mongo-linear-workspace-tenants.js';
import type { LinearWorkspaceTenantDoc } from '../mongo-linear-workspace-tenants.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] };

/**
 * Review R4-cross-connection-uow / R3-race-rollback-unproved: the workspace lookup lives in the directory database (DIRECTORY_CONNECTION: `useDb` of the
 * tenants' connection, so the same MongoClient) and joins the UNIT_OF_WORK transaction of the connection save. Wired as the app wires it: the runner on the
 * main connection, the lookup's model on the directory one; a failure of either write rolls back both.
 */
describe('the Linear connection and its workspace entry, in one Mongo transaction across the two databases', () => {
  let db: TestDatabase;
  let connectionDocs: Model<LinearConnectionDoc>;
  let outbox: Model<OutboxDoc>;
  let entries: Model<LinearWorkspaceTenantDoc>;
  let connections: LinearConnectionRepository;
  let workspaces: LinearWorkspaceTenants;
  let authorizer: FakeLinearAuthorizer;
  let deps: () => LinearConnectionDeps;

  beforeAll(async () => {
    db = await openTestDatabase();
    connectionDocs = db.connection.model<LinearConnectionDoc>('LinearConnection', LinearConnectionSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    entries = db.directory.model<LinearWorkspaceTenantDoc>(LINEAR_WORKSPACE_TENANT_MODEL, LinearWorkspaceTenantSchema);
    await Promise.all([connectionDocs.init(), outbox.init(), entries.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([connectionDocs.deleteMany({}), outbox.deleteMany({}), entries.deleteMany({})]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(linearEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    connections = new MongoLinearConnectionRepository(scoped(connectionDocs), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)));
    workspaces = new MongoLinearWorkspaceTenants(entries, testTenants);
    authorizer = new FakeLinearAuthorizer();
    const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
    const attempts = new InMemoryLinearConnectionAttemptStore();
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const sealer = new FakeSecretSealer();
    const secrets = new FakeLinearSecrets();
    const logger = new FakeAppLogger();
    deps = () => ({ connections, attempts, authorizer, sealer, secrets, clock, contexts, unitOfWork, logger, workspaces });
  });

  const complete = async () => {
    const started = expectOk(await new StartLinearConnection(deps()).execute({ actor: admin }));
    const state = new URL(started.authorizationUrl).searchParams.get('state') ?? '';
    return new CompleteLinearConnection(deps()).execute({ actor: admin, state, code: 'the-code' });
  };
  /** Another organization's entry, committed on its own: a raw driver write carries no ambient session, so it is outside any transaction here. */
  const ownedElsewhere = async (workspaceId: string): Promise<void> => {
    await db.directory.collection<LinearWorkspaceTenantDoc>(LINEAR_WORKSPACE_TENANTS_COLLECTION).insertOne({ _id: workspaceId, tenantId: toBinary(OTHER_TENANT_ID) });
  };
  const owners = async () => (await entries.find({}).lean()).map((doc) => [doc._id, fromBinary(doc.tenantId)]);
  const events = async () => (await outbox.find({}).sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => row.type);
  const workspaceOf = (id: string) => ({ kind: 'OK' as const, appActorId: 'app-user-1', workspace: { id, name: 'Acme', urlKey: 'acme' } });

  it('keeps the lookup in the directory database, on the same client as the connection', () => {
    expect(entries.db.name).not.toBe(connectionDocs.db.name);
    expect(entries.db.getClient()).toBe(connectionDocs.db.getClient());
  });

  it('commits the connection, its event and the workspace entry together', async () => {
    expectOk(await complete());

    expect(await connectionDocs.countDocuments()).toBe(1);
    expect(await events()).toEqual(['linear.connected']);
    expect(await owners()).toEqual([['org-1', TEST_TENANT_ID]]);
  });

  it('rolls the connection and its event back when another organization records the workspace between the check and the commit', async () => {
    const save = connections.save.bind(connections);
    connections.save = async (connection) => {
      const saved = await save(connection);
      // The other organization's request commits meanwhile.
      await ownedElsewhere('org-1');
      return saved;
    };

    expectErr(await complete(), LinearWorkspaceTakenError);

    expect(await connectionDocs.countDocuments()).toBe(0);
    expect(await events()).toEqual([]);
    expect(await owners()).toEqual([['org-1', OTHER_TENANT_ID]]);
    expect(authorizer.revoked).toEqual([]); // same app, same workspace: the other organization's grant is not risked
  });

  it('rolls back the replacement as a whole (the old connection, the forgotten old entry, the new connection) when the new workspace is taken', async () => {
    expectOk(await complete()); // org-1
    await ownedElsewhere('org-2');
    const tenantOf = workspaces.tenantOf.bind(workspaces);
    workspaces.tenantOf = (id) => (id === 'org-2' ? Promise.resolve(None) : tenantOf(id)); // the pre-check misses it: the entry decides inside the transaction
    authorizer.workspaceAnswer = workspaceOf('org-2');

    expectErr(await complete(), LinearWorkspaceTakenError);

    expect((await connectionDocs.find({}).lean()).map((doc) => doc.workspace.id)).toEqual(['org-1']);
    expect(await events()).toEqual(['linear.connected']);
    expect(await owners()).toEqual(
      expect.arrayContaining([
        ['org-1', TEST_TENANT_ID],
        ['org-2', OTHER_TENANT_ID],
      ]),
    );
    expect(await entries.countDocuments()).toBe(2);
  });

  it('keeps the connection when forgetting its workspace fails after the delete, and the entry with it', async () => {
    expectOk(await complete());
    const forget = workspaces.forget.bind(workspaces);
    workspaces.forget = async (id) => {
      await forget(id); // written in the transaction, then the work fails
      throw new Error('directory write failed');
    };

    await expect(new DisconnectLinear(deps()).execute({ actor: admin })).rejects.toThrow('directory write failed');

    expect(await connectionDocs.countDocuments()).toBe(1);
    expect(await events()).toEqual(['linear.connected']);
    expect(await owners()).toEqual([['org-1', TEST_TENANT_ID]]);
  });

  it('forgets the entry with the connection on a disconnect that commits', async () => {
    expectOk(await complete());

    expectOk(await new DisconnectLinear(deps()).execute({ actor: admin }));

    expect(await connectionDocs.countDocuments()).toBe(0);
    expect(await owners()).toEqual([]);
  });
});
