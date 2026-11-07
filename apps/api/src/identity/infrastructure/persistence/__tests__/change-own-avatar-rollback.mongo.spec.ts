import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAvatarImageNormalizer, FakeProviderPictureFetcher, InMemoryAgentAvatarCleanups, InMemoryAgentAvatarStore } from '../../../../../test/fakes/fake-agent-avatar-ports.js';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AgentAvatarBytes, ORPHAN_AVATAR_GRACE_MS } from '../../../application/agent-avatar-bytes.js';
import { AgentProfilePolicy } from '../../../application/agent-profile.policy.js';
import { ChangeOwnAvatar } from '../../../application/change-own-avatar.js';
import { avatarKeyOf } from '../../../application/ports/agent-avatars.js';
import { SweepOrphanAgentAvatars } from '../../../application/sweep-orphan-agent-avatars.js';
import { Agent } from '../../../domain/agent.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7);

/**
 * ChangeOwnAvatar against a real transaction (ADR-0102 §2.4, §9.3): a put that fails rolls the save of the agent back (no committed agent names bytes that were never stored), and the
 * key a rolled-back attempt left to the sweep is never the key a later change commits, even under the same version (the storage id tells them apart).
 */
describe('ChangeOwnAvatar in a Mongo unit of work', () => {
  let resetDirectory: () => Promise<void>;
  let db: TestDatabase;
  let agentDocs: Model<AgentDoc>;
  let outbox: Model<OutboxDoc>;
  let agents: MongoAgentRepository;
  let unitOfWork: MongoTransactionRunner;
  let avatars: InMemoryAgentAvatarStore;
  let cleanups: InMemoryAgentAvatarCleanups;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const logger = new FakeAppLogger();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    agentDocs = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agentDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    agents = new MongoAgentRepository(scoped(agentDocs), scoped(tenantAdminGuardModel(agentDocs.db)), writer, built.directory);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([agentDocs.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
    avatars = new InMemoryAgentAvatarStore();
    cleanups = new InMemoryAgentAvatarCleanups();
  });

  const bytes = () => new AgentAvatarBytes(avatars, cleanups, new InMemoryScheduler(new FakeIdGenerator()), clock, logger);
  const change = () =>
    new ChangeOwnAvatar(agents, new AgentProfilePolicy(), unitOfWork, contexts, avatars, new FakeAvatarImageNormalizer(), new FakeProviderPictureFetcher(), new InMemoryAgentIdentityProviderRepository(), bytes());
  const actorOf = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
  const upload = (agentId: string) => change().execute({ actor: actorOf(agentId), agentId, image: { kind: 'UPLOAD', bytes: PNG } });
  const storedAvatar = async (agentId: string) => (await agents.findById(agentId)).unwrap().toSnapshot().avatar;

  async function anAgentWithAvatar(): Promise<string> {
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, system()));
    expectOk(await agents.save(agent));
    expectOk(await upload(agent.id));
    await outbox.deleteMany({});
    return agent.id;
  }

  it('leaves the stored agent and the outbox as they were when the put of the bytes fails', async () => {
    const agentId = await anAgentWithAvatar();
    const before = await storedAvatar(agentId);
    avatars.failPuts = true;
    await expect(upload(agentId)).rejects.toThrow('avatar store unavailable');
    expect(await storedAvatar(agentId)).toEqual(before);
    expect(await outbox.countDocuments()).toBe(0);
    // The committed image is still served: its bytes were not touched.
    expect((await avatars.open(avatarKeyOf(TEST_TENANT_ID, agentId, before!), 256)).isSome()).toBe(true);
  });

  it('never lets the sweep delete the bytes a later change commits under the version a rolled-back attempt left to it', async () => {
    const agentId = await anAgentWithAvatar();
    avatars.failPuts = true;
    await expect(upload(agentId)).rejects.toThrow('avatar store unavailable'); // rolled back: its key is noted for the sweep
    avatars.failPuts = false;
    clock.advance({ milliseconds: ORPHAN_AVATAR_GRACE_MS + 1 });
    let committed: Awaited<ReturnType<typeof storedAvatar>> = null;
    // The interleaving: the sweep reads the agent (still on the old image), a new change commits, then the sweep deletes the noted key.
    const racing = {
      findById: async (id: string) => {
        const found = await agents.findById(id);
        if (committed === null) {
          expectOk(await upload(agentId));
          committed = await storedAvatar(agentId);
        }
        return found;
      },
    };
    await new SweepOrphanAgentAvatars({ agents: racing, cleanups, store: avatars, clock, logger }).execute(TEST_TENANT_ID);
    expect(committed).not.toBeNull();
    expect(await storedAvatar(agentId)).toEqual(committed);
    expect((await avatars.open(avatarKeyOf(TEST_TENANT_ID, agentId, committed!), 256)).isSome()).toBe(true);
    expect((await avatars.open(avatarKeyOf(TEST_TENANT_ID, agentId, committed!), 64)).isSome()).toBe(true);
  });
});
