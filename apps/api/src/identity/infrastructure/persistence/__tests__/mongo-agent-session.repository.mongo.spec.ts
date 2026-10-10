import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { isDuplicateKeyOn } from '../../../../shared/infrastructure/persistence/mongo-errors.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AgentSession } from '../../../domain/agent-session.js';
import { AgentSessionSchema } from '../agent-session.schema.js';
import type { AgentSessionDoc } from '../agent-session.schema.js';
import { MongoAgentSessionRepository } from '../mongo-agent-session.repository.js';
import { agentSessionRepositoryContract } from './agent-session.repository.contract.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const HASH = 'c'.repeat(64);
const SUBJECT = 'subject-that-must-stay-out-of-events';

describe('MongoAgentSessionRepository', () => {
  let db: TestDatabase;
  let sessions: Model<AgentSessionDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentSessionRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    sessions = db.directory.model<AgentSessionDoc>('AgentSession', AgentSessionSchema); // the directory database (ADR-0030 §3): a refresh finds its tenant there
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([sessions.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoAgentSessionRepository(scoped(sessions), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([sessions.deleteMany({}), outbox.deleteMany({})]);
  };

  agentSessionRepositoryContract(() =>
    Promise.resolve({
      repository,
      reset,
      eventTypes: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => row.type),
      events: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  // In the future of the real clock: the TTL monitor of MongoDB (real time) must never purge a session in the middle of a test.
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2036-06-01T12:00:00.000Z')), new FakeIdGenerator());
  const opened = (tokenHash = HASH): AgentSession =>
    expectOk(AgentSession.open({ agentId: '00000000-0000-7000-8000-00000000a001', provider: 'google', subject: SUBJECT, tokenHash }, { maxSeconds: 36_000, idleSeconds: 7_200 }, contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }))));

  it('keeps the hash and the subject in the session and neither in an event', async () => {
    await reset();
    expectOk(await repository.save(opened()));
    const raw = await sessions.collection.findOne({});
    expect(raw).toMatchObject({ tokenHash: HASH, subject: SUBJECT });
    expect(JSON.stringify(await outbox.find().lean())).not.toMatch(new RegExp(`${SUBJECT}|${HASH}`));
  });

  it('has a unique index on the current token hash in the whole installation: the same token never belongs to two sessions, of any tenant', async () => {
    await reset();
    expectOk(await repository.save(opened()));
    const failure = await inTenant(OTHER_TENANT_ID, () => repository.save(opened())).then(() => undefined, (error: unknown) => error);
    expect(isDuplicateKeyOn(failure, 'tokenHash')).toBe(true);
    const unique = (await sessions.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tokenHash: 1 }]);
  });

  it('lets the TTL index remove a session some days after its absolute expiry, never before', async () => {
    await reset();
    expectOk(await repository.save(opened()));
    const raw = (await sessions.collection.findOne({})) as unknown as AgentSessionDoc;
    expect(raw.purgeAt.getTime() - raw.absoluteExpiresAt.getTime()).toBe(7 * 86_400_000);
    const ttl = (await sessions.collection.indexes()).find((i) => i.key['purgeAt'] === 1);
    expect(ttl?.expireAfterSeconds).toBe(0);
  });
});
