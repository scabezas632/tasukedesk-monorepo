import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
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
import { AgentProfilePolicy } from '../../../application/agent-profile.policy.js';
import { UnlinkOwnIdentity } from '../../../application/unlink-own-identity.js';
import { Agent } from '../../../domain/agent.js';
import type { LinkedIdentity } from '../../../domain/agent.js';
import { AgentIdentityProvider } from '../../../domain/agent-identity-provider.js';
import { AgentSession } from '../../../domain/agent-session.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { AgentSessionSchema } from '../agent-session.schema.js';
import type { AgentSessionDoc } from '../agent-session.schema.js';
import { AgentSignInSchema } from '../agent-sign-in.schema.js';
import type { AgentSignInDoc } from '../agent-sign-in.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { MongoAgentSessionRepository } from '../mongo-agent-session.repository.js';
import { MongoAgentSignIns } from '../mongo-agent-sign-ins.js';

const CURRENT: LinkedIdentity = { provider: 'acme-sso', subject: 'ada-acme' };
const UNLINKED: LinkedIdentity = { provider: 'other-sso', subject: 'ada-other' };
const SIGNED_IN_AT = new Date(Date.UTC(2026, 10, 7, 9));

/**
 * ADR-0102 §4.2, §4.5 on the real replica set: the unlink forgets the last sign-in of the identity in its own unit of work, so an unlink that fails after the forget
 * (the revocation of a session opened with that identity is refused, or the store fails) forgets nothing. The in-memory fakes have no transaction: only here can the
 * claim be seen.
 */
describe('an unlink that fails after forgetting the sign-in keeps it (MongoDB)', () => {
  let db: TestDatabase;
  let agentDocs: Model<AgentDoc>;
  let sessionDocs: Model<AgentSessionDoc>;
  let signInDocs: Model<AgentSignInDoc>;
  let outbox: Model<OutboxDoc>;
  let resetDirectory: () => Promise<void>;
  let agents: MongoAgentRepository;
  let sessions: MongoAgentSessionRepository;
  let signIns: MongoAgentSignIns;
  let unitOfWork: MongoTransactionRunner;
  const providers = new InMemoryAgentIdentityProviderRepository();
  const contexts = new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    agentDocs = db.connection.model<AgentDoc>('Agent', AgentSchema);
    sessionDocs = db.directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema); // ADR-0030 §3: one transaction spans both databases
    signInDocs = db.connection.model<AgentSignInDoc>('AgentSignIn', AgentSignInSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agentDocs.init(), sessionDocs.init(), signInDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const directory = await testDirectory(db);
    resetDirectory = directory.reset;
    agents = new MongoAgentRepository(scoped(agentDocs), scoped(tenantAdminGuardModel(agentDocs.db)), writer, directory.directory);
    sessions = new MongoAgentSessionRepository(scoped(sessionDocs), writer);
    signIns = new MongoAgentSignIns(scoped(signInDocs));
    for (const slug of ['acme-sso', 'other-sso']) {
      const issuer = `https://login.${slug}.example.com`;
      expectOk(await providers.save(expectOk(AgentIdentityProvider.create({ slug, displayName: slug, issuer, jwksUri: `${issuer}/jwks`, ssoUrl: `${issuer}/sso` }, system()))));
    }
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([agentDocs.deleteMany({}), sessionDocs.deleteMany({}), signInDocs.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  });

  /** Ada, with both identities, a sign-in noted for each and an open session of the one she unlinks (so the unlink goes on to revoke it after the forget). */
  const ada = async (): Promise<{ agent: Agent; actor: ActorRef; session: AgentSession }> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, system()));
    for (const identity of [CURRENT, UNLINKED]) expectOk(agent.linkIdentity(identity, system()));
    expectOk(await agents.save(agent));
    for (const identity of [CURRENT, UNLINKED]) await signIns.record(agent.id, identity, SIGNED_IN_AT);
    const session = expectOk(AgentSession.open({ agentId: agent.id, ...UNLINKED, tokenHash: 'a'.repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, system()));
    expectOk(await sessions.save(session));
    await outbox.deleteMany({});
    return { agent, actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: false, memberships: [], teamIds: [] }, session };
  };
  const unlinkWith = (store: MongoAgentSessionRepository) => new UnlinkOwnIdentity(agents, new AgentProfilePolicy(), unitOfWork, contexts, store, providers, signIns);
  const signInsOf = async (agentId: string) => [...(await signIns.of(agentId))].sort((a, b) => a.provider.localeCompare(b.provider));
  const identitiesOf = async (agentId: string) => (await agents.findById(agentId)).unwrap().toSnapshot().identities;

  it('forgets the sign-in of the identity it unlinks once the unlink commits', async () => {
    const { agent, actor } = await ada();
    expectOk(await unlinkWith(sessions).execute({ actor, agentId: agent.id, provider: UNLINKED.provider, currentSession: CURRENT }));
    expect(await signInsOf(agent.id)).toEqual([{ ...CURRENT, at: SIGNED_IN_AT }]);
    expect(await identitiesOf(agent.id)).toEqual([CURRENT]);
  });

  it('keeps the sign-in, and the identity, when the revocation of its session is refused after the forget', async () => {
    const { agent, actor, session } = await ada();
    const refusing = Object.assign(Object.create(sessions) as MongoAgentSessionRepository, {
      save: () => Promise.resolve(Err(new ConcurrencyError('AgentSession', session.id))), // a refresh of that session won the race
    });
    expectErr(await unlinkWith(refusing).execute({ actor, agentId: agent.id, provider: UNLINKED.provider, currentSession: CURRENT }), ConcurrencyError);
    expect(await signInsOf(agent.id)).toEqual([{ ...CURRENT, at: SIGNED_IN_AT }, { ...UNLINKED, at: SIGNED_IN_AT }]);
    expect(await identitiesOf(agent.id)).toEqual([CURRENT, UNLINKED]);
    expect(await outbox.countDocuments()).toBe(0);
  });

  it('keeps the sign-in, and the identity, when the store fails after the forget', async () => {
    const { agent, actor } = await ada();
    const failing = Object.assign(Object.create(sessions) as MongoAgentSessionRepository, {
      findActiveByAgent: () => Promise.reject(new Error('database unavailable')),
    });
    await expect(unlinkWith(failing).execute({ actor, agentId: agent.id, provider: UNLINKED.provider, currentSession: CURRENT })).rejects.toThrow('database unavailable');
    expect(await signInsOf(agent.id)).toEqual([{ ...CURRENT, at: SIGNED_IN_AT }, { ...UNLINKED, at: SIGNED_IN_AT }]);
    expect(await identitiesOf(agent.id)).toEqual([CURRENT, UNLINKED]);
    expect(await outbox.countDocuments()).toBe(0);
  });
});
