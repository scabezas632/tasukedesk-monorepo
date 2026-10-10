import { enabledProviders } from '../../../../../test/support/admission.js';
import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { UnlimitedRateLimiter } from '../../../../../test/fakes/fake-rate-limiter.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Some } from '../../../../shared/kernel/result.js';
import { AgentSession } from '../../../domain/agent-session.js';
import type { AgentByIdentityQuery } from '../../../application/ports/agent-by-identity.query.js';
import { RefreshAgentSession } from '../../../application/refresh-agent-session.js';
import { CryptoSessionTokens } from '../../crypto-session-tokens.js';
import { AgentSessionSchema } from '../agent-session.schema.js';
import type { AgentSessionDoc } from '../agent-session.schema.js';
import { MongoAgentSessionRepository } from '../mongo-agent-session.repository.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

const AGENT = '00000000-0000-7000-8000-00000000a001';
const POLICY = { maxSeconds: 36_000, idleSeconds: 7_200 };

/** Real writes with version checks: of several refreshes with the same token, whichever commits first rotates and the rest re-read and find it retired a moment ago (R4 revised, ADR-0040). */
describe('refreshing with the same token concurrently against Mongo', () => {
  let db: TestDatabase;
  let docs: Model<AgentSessionDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentSessionRepository;
  const tokens = new CryptoSessionTokens(Buffer.alloc(32, 3));
  // In the future of the real clock: the TTL monitor of MongoDB (real time) must never purge a session in the middle of a test.
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2036-06-01T12:00:00.000Z')), new FakeIdGenerator());
  const holder: AgentByIdentityQuery = { findActive: () => Promise.resolve(Some({ agentId: AGENT, tenantAdmin: false, memberships: [] })) };
  const issuer = { issue: () => Promise.resolve({ accessToken: 'access', expiresIn: 900 }) };

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema); // where the app keeps them (ADR-0030 §3)
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    repository = new MongoAgentSessionRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
  });

  async function openSession(): Promise<string> {
    const first = tokens.generate();
    const session = expectOk(AgentSession.open({ agentId: AGENT, provider: 'google', subject: 'ada', tokenHash: first.hash }, POLICY, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await repository.save(session));
    await outbox.deleteMany({});
    return first.plaintext;
  }
  const refresher = () => new RefreshAgentSession(holder, enabledProviders({ slug: 'google', issuer: 'https://accounts.google.com' }), issuer, repository, tokens, contexts, new UnlimitedRateLimiter(), POLICY);

  it('gives all of N concurrent refreshes with the same token the same successor, and keeps the session', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
      const first = await openSession();
      const results = await Promise.all(Array.from({ length: 12 }, () => refresher().execute({ tenantId: TEST_TENANT_ID, refreshToken: first })));
      const successors = new Set(results.map((result) => expectOk(result).refreshToken));
      expect(successors.size).toBe(1);
      const [stored] = await docs.find().lean();
      expect(stored?.revokedAt).toBeNull();
      expect(stored?.retiredHashes).toHaveLength(1); // one rotation, however many asked
      expect(stored?.version).toBe(2); // opened (1) and rotated once (2)
      expect(await outbox.countDocuments()).toBe(0); // no reuse revocation, and a refresh is not audited
      expectOk(await refresher().execute({ tenantId: TEST_TENANT_ID, refreshToken: [...successors][0] as string })); // the one pair everybody got is the live one
    }
  });

  it('keeps the chain single over several rotations with a retry at each step', async () => {
    let current = await openSession();
    for (let step = 0; step < 4; step += 1) {
      const pair = await Promise.all([refresher().execute({ tenantId: TEST_TENANT_ID, refreshToken: current }), refresher().execute({ tenantId: TEST_TENANT_ID, refreshToken: current })]);
      const [a, b] = pair.map((result) => expectOk(result).refreshToken);
      expect(a).toBe(b);
      current = a as string;
    }
    expect((await docs.find().lean())[0]?.revokedAt).toBeNull();
  });
});
