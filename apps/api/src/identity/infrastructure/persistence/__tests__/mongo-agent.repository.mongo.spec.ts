import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { Err } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { IdentityAlreadyLinkedError } from '../../../domain/identity.errors.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Agent } from '../../../domain/agent.js';
import { DEFAULT_AGENT_PREFERENCES } from '../../../domain/agent-preferences.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { agentRepositoryContract } from './agent.repository.contract.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoAgentRepository', () => {
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentRepository;
  let unitOfWork: MongoTransactionRunner;
  let directory: DirectoryModels;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    const built = await testDirectory(db);
    [directory, resetDirectory] = [built.models, built.reset];
    unitOfWork = new MongoTransactionRunner(db.connection);
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)), built.directory);
  });
  afterAll(async () => {
    await db.close();
  });

  agentRepositoryContract(() =>
    Promise.resolve({
      repository,
      query: repository,
      reset: async () => {
        await Promise.all([agents.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
      },
    }),
  );

  describe('its identities in the global directory (ADR-0030 §3; Q1: unique per tenant)', () => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const entries = async () =>
      (await directory.agentIdentities.find().lean()).map((doc) => ({ tenantId: fromBinary(doc.tenantId), agentId: fromBinary(doc.agentId), provider: doc.provider, subject: doc.subject })).sort((a, b) => a.tenantId.localeCompare(b.tenantId));
    const linked = (subject: string): Agent => {
      const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx()));
      expectOk(agent.linkIdentity({ provider: 'google', subject }, ctx()));
      return agent;
    };

    it('records the identities of the agent with it, in its tenant: the same account in another tenant is another entry', async () => {
      await Promise.all([agents.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
      const ada = linked('subject-1');
      expectOk(await repository.save(ada));
      const other = await inTenant(OTHER_TENANT_ID, async () => {
        const agent = linked('subject-1');
        expectOk(await repository.save(agent));
        return agent;
      });
      expect(await entries()).toEqual([
        { tenantId: TEST_TENANT_ID, agentId: ada.id, provider: 'google', subject: 'subject-1' },
        { tenantId: OTHER_TENANT_ID, agentId: other.id, provider: 'google', subject: 'subject-1' },
      ].sort((a, b) => a.tenantId.localeCompare(b.tenantId)));
    });

    it('forgets an identity the agent no longer holds', async () => {
      await Promise.all([agents.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
      expectOk(await repository.save(linked('subject-2')));
      const [stored] = await agents.find().lean();
      const agent = (await repository.findById(fromBinary(stored?._id as never))).unwrap();
      expectOk(agent.unlinkIdentity({ provider: 'google', subject: 'subject-2' }, ctx()));
      expectOk(await repository.save(agent));
      expect(await entries()).toEqual([]);
    });

    // P2: the directory's per-tenant identity key is a second guard of "one identity, one agent of a tenant". Its refusal is the same answer as the agents' own index
    // (IdentityAlreadyLinkedError naming the provider, never the subject), and nothing of the agent is written.
    it('answers IdentityAlreadyLinkedError when the directory says another agent of the tenant holds the identity, writing nothing', async () => {
      await Promise.all([agents.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
      await directory.agentIdentities.create({ _id: JSON.stringify([TEST_TENANT_ID, 'google', 'subject-4']), tenantId: toBinary(TEST_TENANT_ID), agentId: toBinary('00000000-0000-7000-8000-0000000000e9'), provider: 'google', subject: 'subject-4' });
      const agent = linked('subject-4');
      const error = expectErr(await repository.save(agent), IdentityAlreadyLinkedError);
      expect(error.provider).toBe('google');
      expect(error.message).not.toContain('subject-4');
      expect([await agents.countDocuments(), await outbox.countDocuments()]).toEqual([0, 0]);
    });

    it('records nothing when the unit of work of the agent rolls back: no orphan entry', async () => {
      await Promise.all([agents.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
      await unitOfWork.run(async (): Promise<Result<void, string>> => {
        expectOk(await repository.save(linked('subject-3')));
        return Err('rolled back');
      });
      expect([await agents.countDocuments(), await entries()]).toEqual([0, []]);
    });
  });

  it('writes the events with the aggregate, validated against the identity contracts, and no personal data', async () => {
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-123' }, ctx));
    expectOk(await repository.save(agent));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type).sort()).toEqual(['identity.agent-registered', 'identity.identity-linked']);
    expect(JSON.stringify(rows)).not.toMatch(/ada|example|subject-123/i);
    expect(agent.peekEvents()).toEqual([]);
  });

  // ADR-0102: staging and every installation hold agents written before the profile existed. They read as the defaults, with no migration.
  it('reads an agent stored before the profile existed with no avatar and the default preferences', async () => {
    const id = '00000000-0000-7000-8000-0000000000e1';
    await agents.collection.insertOne({
      _id: toBinary(id) as never, version: 3, tenantId: toBinary(TEST_TENANT_ID), displayName: 'Ada', email: null, active: true, tenantAdmin: false, identities: [], memberships: [],
    });
    expect((await repository.findById(id)).unwrap().toSnapshot()).toMatchObject({ version: 3, avatar: null, preferences: DEFAULT_AGENT_PREFERENCES });
  });

  it('reads a stored preference this version does not know as its default, never failing the read', async () => {
    const id = '00000000-0000-7000-8000-0000000000e2';
    await agents.collection.insertOne({
      _id: toBinary(id) as never, version: 1, tenantId: toBinary(TEST_TENANT_ID), displayName: 'Ada', email: null, active: true, tenantAdmin: false, identities: [], memberships: [],
      avatar: { version: 1 }, preferences: { theme: 'neon', inboxDensity: 'compact', notifications: { RETIRED_KIND: { PANEL: false } } },
    });
    expect((await repository.findById(id)).unwrap().toSnapshot()).toMatchObject({ avatar: { version: 1 }, preferences: { ...DEFAULT_AGENT_PREFERENCES, inboxDensity: 'compact' } });
  });

  it('writes the profile events validated against their contracts, without the name or a preference value', async () => {
    await outbox.deleteMany({});
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.changeAvatar({ kind: 'PROVIDER', provider: 'acme-sso' }, ctx));
    expectOk(agent.removeAvatar(ctx, { removedBy: '00000000-0000-7000-8000-0000000000ad', reason: 'INAPPROPRIATE' }));
    expectOk(agent.rename('Grace Hopper', { provider: 'acme-sso' }, ctx));
    expectOk(agent.updatePreferences({ timeZone: 'America/Santiago' }, ctx));
    expectOk(await repository.save(agent));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type).sort()).toEqual(['identity.agent-avatar-changed', 'identity.agent-avatar-removed', 'identity.agent-preferences-updated', 'identity.agent-registered', 'identity.agent-renamed']);
    expect(JSON.stringify(rows)).not.toMatch(/grace|hopper|santiago/i);
  });

  it('has the partial unique identity index, unique per tenant (ADR-0030)', async () => {
    const index = (await agents.collection.indexes()).find((i) => i.unique === true && 'identities.provider' in i.key);
    expect(index?.partialFilterExpression).toEqual({ 'identities.provider': { $exists: true } });
    expect(Object.keys(index?.key ?? {})).toEqual(['tenantId', 'identities.provider', 'identities.subject']);
  });
});
