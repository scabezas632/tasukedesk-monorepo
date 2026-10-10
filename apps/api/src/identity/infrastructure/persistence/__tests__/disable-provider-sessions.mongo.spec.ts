import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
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
import type { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { IdentityProviderAdministrationPolicy } from '../../../application/identity-provider-administration.policy.js';
import { SetIdentityProviderEnabled } from '../../../application/set-identity-provider-enabled.js';
import { AgentIdentityProvider } from '../../../domain/agent-identity-provider.js';
import { AgentSession } from '../../../domain/agent-session.js';
import { AgentIdentityProviderSchema } from '../agent-identity-provider.schema.js';
import type { AgentIdentityProviderDoc } from '../agent-identity-provider.schema.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { AGENT_SESSIONS_COLLECTION, AgentSessionSchema } from '../agent-session.schema.js';
import type { AgentSessionDoc } from '../agent-session.schema.js';
import { MongoAgentIdentityProviderRepository } from '../mongo-agent-identity-provider.repository.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { MongoAgentSessionRepository } from '../mongo-agent-session.repository.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000c1', tenantAdmin: true, memberships: [], teamIds: [] };
const AGENT = '00000000-0000-7000-8000-00000000a001';

/**
 * ADR-0046 §12 (F30): disabling a provider revokes the sessions opened through it in one bulk write, in the unit of work of the change, on real transactions. A panel
 * refresh that rotates a session between the read of the open sessions and the bulk write makes the store refuse the write; the unit of work runs again and revokes the
 * session as it is then, with one event. The fake time is in the future of the real clock: the TTL monitor never removes a session in the middle of a test.
 */
describe('disabling a provider against a panel refresh racing it', () => {
  let db: TestDatabase;
  let sessionDocs: Model<AgentSessionDoc>;
  let providerDocs: Model<AgentIdentityProviderDoc>;
  let outbox: Model<OutboxDoc>;
  let providers: MongoAgentIdentityProviderRepository;
  let agents: MongoAgentRepository;
  let writer: AggregateWriter;
  let unitOfWork: MongoTransactionRunner;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2036-06-01T12:00:00.000Z')), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    const agentDocs = db.connection.model<AgentDoc>('Agent', AgentSchema);
    providerDocs = db.connection.model<AgentIdentityProviderDoc>('AgentIdentityProvider', AgentIdentityProviderSchema);
    sessionDocs = db.directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema); // ADR-0030 §3: one transaction spans both databases
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agentDocs.init(), providerDocs.init(), sessionDocs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    agents = new MongoAgentRepository(scoped(agentDocs), scoped(tenantAdminGuardModel(agentDocs.db)), writer, (await testDirectory(db)).directory);
    providers = new MongoAgentIdentityProviderRepository(scoped(providerDocs), writer);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([providerDocs.deleteMany({}), sessionDocs.deleteMany({}), outbox.deleteMany({})]);
  });

  /** The sessions collection, except that the first `refreshes` reads are followed by a refresh of each session read, committed on its own (a raw driver write). */
  function racedBy(refreshes: number): { collection: TenantScopedCollection<AgentSessionDoc>; refreshed: () => number } {
    let done = 0;
    const collection = scoped(sessionDocs);
    const find = collection.find.bind(collection);
    collection.find = async (filter, options) => {
      const found = await find(filter, options);
      if (done < refreshes) {
        done += 1;
        for (const doc of found) await db.directory.collection(AGENT_SESSIONS_COLLECTION).updateOne({ _id: doc._id }, { $inc: { version: 1 }, $set: { rotatedAt: new Date() } });
      }
      return found;
    };
    return { collection, refreshed: () => done };
  }

  it.each([1, 3])('disables the provider and revokes the session as it is after %i refresh(es) won the race, with one event of each', async (refreshes) => {
    const provider = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, system()));
    expectOk(await providers.save(provider));
    const session = expectOk(AgentSession.open({ agentId: AGENT, provider: 'acme-sso', subject: 'ada', tokenHash: 'a'.repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, system()));
    const race = racedBy(refreshes);
    const sessions = new MongoAgentSessionRepository(race.collection, writer);
    expectOk(await sessions.save(session));
    await outbox.deleteMany({});
    const disable = new SetIdentityProviderEnabled(providers, agents, sessions, new IdentityProviderAdministrationPolicy(), unitOfWork, contexts);
    expectOk(await disable.execute({ actor: admin, providerId: provider.id, enabled: false }));
    expect(race.refreshed()).toBe(refreshes);
    const stored = await sessionDocs.findOne({ _id: toBinary(session.id) as never }).lean();
    expect(stored).toMatchObject({ revokedReason: 'PROVIDER_DISABLED', version: 1 + refreshes + 1 });
    expect((await providerDocs.findById(toBinary(provider.id)).lean())?.enabled).toBe(false);
    // The attempts the conflicts aborted left nothing behind.
    expect((await outbox.find().lean()).map((row) => row.type).sort()).toEqual(['identity.agent-session-revoked', 'identity.identity-provider-disabled']);
  });

  // F36: the bulk write must revoke every session the read found. One that changed in between without a write conflict (here a logout written in the same
  // transaction, the way a store that does not see the conflict would let it through) is not revoked by the bulk write: no event may claim it was, and the
  // whole change is refused as a concurrent modification.
  it('refuses the change when the bulk write revokes fewer sessions than it read, and writes nothing, not one event', async () => {
    const provider = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, system()));
    expectOk(await providers.save(provider));
    const opened = [1, 2].map((n) => expectOk(AgentSession.open({ agentId: AGENT, provider: 'acme-sso', subject: `ada-${n}`, tokenHash: String(n).repeat(64) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, system())));
    const collection = scoped(sessionDocs);
    const updateMany = collection.updateMany.bind(collection);
    collection.updateMany = async (filter, update) => {
      await collection.updateOne({ _id: toBinary(opened[0]?.id ?? '') }, { $set: { revokedAt: new Date(), revokedReason: 'LOGOUT' }, $inc: { version: 1 } }); // between the read and the write
      return updateMany(filter, update);
    };
    const sessions = new MongoAgentSessionRepository(collection, writer);
    for (const session of opened) expectOk(await sessions.save(session));
    await outbox.deleteMany({});
    const disable = new SetIdentityProviderEnabled(providers, agents, sessions, new IdentityProviderAdministrationPolicy(), unitOfWork, contexts);
    expectErr(await disable.execute({ actor: admin, providerId: provider.id, enabled: false }), ConcurrencyError);
    expect((await providerDocs.findById(toBinary(provider.id)).lean())?.enabled).toBe(true);
    expect((await sessionDocs.find().lean()).map((doc) => [doc.revokedAt, doc.version])).toEqual([[null, 1], [null, 1]]);
    expect(await outbox.find().lean()).toEqual([]);
  });
});
