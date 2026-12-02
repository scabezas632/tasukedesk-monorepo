import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { InMemoryAgentIdentityProviderRepository } from '../../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentInvitationStore } from '../../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { Agent } from '../../../domain/agent.js';
import { AgentSession } from '../../../domain/agent-session.js';
import type { AgentSessionRepository } from '../../../domain/agent-session.repository.js';
import { AgentAdministrationPolicy } from '../../../application/agent-administration.policy.js';
import { DeactivateAgent } from '../../../application/deactivate-agent.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { AGENT_SESSIONS_COLLECTION, AgentSessionSchema } from '../agent-session.schema.js';
import type { AgentSessionDoc } from '../agent-session.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { MongoAgentSessionRepository } from '../mongo-agent-session.repository.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000c1', tenantAdmin: true, memberships: [], teamIds: [] };

/**
 * A panel refresh rotates the session of the agent that is being offboarded. The deactivation reads the sessions inside its transaction, and a refresh that commits after that read
 * writes the same document: Mongo refuses the write of the transaction (a write conflict) and the driver runs the whole unit of work again against the new state. This pins that offboarding
 * is not refused by a refresh that wins the race (F17 of the review of the session code), however many times it wins within the driver's retry.
 */
describe('DeactivateAgent against a panel refresh racing it (ADR-0040)', () => {
  let resetDirectory: () => Promise<void>;
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let sessionDocs: Model<AgentSessionDoc>;
  let outbox: Model<OutboxDoc>;
  let agentRepository: MongoAgentRepository;
  let sessionRepository: MongoAgentSessionRepository;
  let unitOfWork: MongoTransactionRunner;
  const contexts = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    // ADR-0030 §3: the sessions live in the directory database, the agents in the tenants' one: one transaction spans both, as in the app.
    sessionDocs = db.directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), sessionDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    agentRepository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), writer, built.directory);
    sessionRepository = new MongoAgentSessionRepository(scoped(sessionDocs), writer);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([agents.deleteMany({}), sessionDocs.deleteMany({}), outbox.deleteMany({}), resetDirectory()]); // the identities of the deleted agents too
  });

  async function seed(): Promise<{ agentId: string; sessionId: string }> {
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, system()));
    expectOk(agent.linkIdentity({ provider: 'google', subject: 'ada' }, system()));
    expectOk(await agentRepository.save(agent));
    const session = expectOk(AgentSession.open({ agentId: agent.id, provider: 'google', subject: 'ada', tokenHash: 'a'.repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, system()));
    expectOk(await sessionRepository.save(session));
    await outbox.deleteMany({}); // the events of the seeding are not what the tests look at
    return { agentId: agent.id, sessionId: session.id };
  }

  /** The refresh of the panel, committed on its own (a raw driver write does not join the deactivation's transaction), right after the deactivation read the session. */
  function racedBy(refreshes: number): { sessions: AgentSessionRepository; refreshed: () => number } {
    let done = 0;
    return {
      refreshed: () => done,
      sessions: {
        findByTokenHash: (hash) => sessionRepository.findByTokenHash(hash),
        findById: (id) => sessionRepository.findById(id),
        revokeOpenByProvider: (provider, reason, ctx) => sessionRepository.revokeOpenByProvider(provider, reason, ctx),
        save: (session) => sessionRepository.save(session),
        findActiveByAgent: async (agentId) => {
          const found = await sessionRepository.findActiveByAgent(agentId);
          if (done < refreshes) {
            done += 1;
            for (const session of found) {
              await db.directory.collection(AGENT_SESSIONS_COLLECTION).updateOne({ _id: toBinary(session.id) }, { $inc: { version: 1 }, $set: { rotatedAt: new Date() } });
            }
          }
          return found;
        },
      },
    };
  }

  const deactivate = (sessions: AgentSessionRepository) => new DeactivateAgent(agentRepository, new AgentAdministrationPolicy(), unitOfWork, contexts, sessions, new InMemoryAgentIdentityProviderRepository(), new InMemoryAgentInvitationStore(), new InMemoryEventRecorder(), new InMemoryPersonalAccessTokenRepository());

  it('is not refused by a refresh that rotates the session between the read and the save: it deactivates and revokes the session that exists then', async () => {
    const { agentId, sessionId } = await seed();
    const race = racedBy(1);
    expectOk(await deactivate(race.sessions).execute({ actor: admin, agentId }));
    expect(race.refreshed()).toBe(1);
    expect((await agents.findOne({ _id: toBinary(agentId) as never }))?.active).toBe(false);
    const stored = await sessionDocs.findOne({ _id: toBinary(sessionId) as never }).lean();
    expect(stored?.revokedReason).toBe('AGENT_DEACTIVATED');
    // The attempt the conflict aborted left nothing behind: one event of each.
    const types = (await outbox.find().lean()).map((row) => row.type).sort();
    expect(types).toEqual(['identity.agent-deactivated', 'identity.agent-session-revoked']);
  });

  it('keeps going through several refreshes in a row', async () => {
    const { agentId, sessionId } = await seed();
    const race = racedBy(3);
    expectOk(await deactivate(race.sessions).execute({ actor: admin, agentId }));
    expect(race.refreshed()).toBe(3);
    expect((await sessionDocs.findOne({ _id: toBinary(sessionId) as never }).lean())?.revokedReason).toBe('AGENT_DEACTIVATED');
  });

  it('rolls the deactivation back and answers a ConcurrencyError (409, retryable) if a store ever refuses the save of a session', async () => {
    const { agentId, sessionId } = await seed();
    const refusing: AgentSessionRepository = {
      findByTokenHash: (hash) => sessionRepository.findByTokenHash(hash),
      findById: (id) => sessionRepository.findById(id),
      findActiveByAgent: (id) => sessionRepository.findActiveByAgent(id),
      revokeOpenByProvider: (provider, reason, ctx) => sessionRepository.revokeOpenByProvider(provider, reason, ctx),
      save: (session) => Promise.resolve(Err(new ConcurrencyError('AgentSession', session.id))),
    };
    const result = await deactivate(refusing).execute({ actor: admin, agentId });
    expect(result.unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await agents.findOne({ _id: toBinary(agentId) as never }))?.active).toBe(true); // the agent save was rolled back with it
    expect((await sessionDocs.findOne({ _id: toBinary(sessionId) as never }).lean())?.revokedAt).toBeNull();
    expect(await outbox.countDocuments()).toBe(0);
  });
});
