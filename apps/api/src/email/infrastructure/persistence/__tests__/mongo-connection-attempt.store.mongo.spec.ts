import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { MailboxConnectionAttempt } from '../../../application/ports/mailbox-connection.js';
import { MailboxConnectionAttemptSchema, MongoConnectionAttemptStore } from '../mongo-connection-attempt.store.js';
import type { MailboxConnectionAttemptDoc } from '../mongo-connection-attempt.store.js';

const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const AGENT = '00000000-0000-7000-8000-0000000000a7';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000a8';
const NOW = new Date('2026-10-12T10:00:00.000Z');
const attempt = (stateHash: string): MailboxConnectionAttempt => ({
  stateHash, mailboxId: MAILBOX, agentId: AGENT, codeVerifier: 'sealed-verifier' as SealedSecret, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 600_000),
});

/** The single-use connection attempts (ADR-0048 §2) on a real replica set: consumed once, by the agent who started them, before they expire, in their organization. */
describe('MongoConnectionAttemptStore', () => {
  let db: TestDatabase;
  let model: Model<MailboxConnectionAttemptDoc>;
  let store: MongoConnectionAttemptStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<MailboxConnectionAttemptDoc>('MailboxConnectionAttempt', MailboxConnectionAttemptSchema);
    await model.init();
    store = new MongoConnectionAttemptStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  it('gives an attempt back once, to the agent who started it, and keeps it from anybody else', async () => {
    await store.save(attempt('h1'));
    expect((await store.consume('h1', OTHER_AGENT, NOW)).isNone()).toBe(true);
    expect((await store.consume('h1', AGENT, NOW)).unwrap()).toEqual(attempt('h1'));
    expect((await store.consume('h1', AGENT, NOW)).isNone()).toBe(true);
  });

  it('gives nothing for an expired attempt, nor for one of another organization', async () => {
    await store.save(attempt('h2'));
    expect((await store.consume('h2', AGENT, new Date(NOW.getTime() + 600_000))).isNone()).toBe(true);
    await store.save(attempt('h3'));
    expect((await inTenant(OTHER_TENANT_ID, () => store.consume('h3', AGENT, NOW))).isNone()).toBe(true);
    expect((await inTenant(TEST_TENANT_ID, () => store.consume('h3', AGENT, NOW))).isSome()).toBe(true);
  });

  it('lets exactly one of two concurrent returns with one state through', async () => {
    await store.save(attempt('h4'));
    const results = await Promise.all([store.consume('h4', AGENT, NOW), store.consume('h4', AGENT, NOW)]);
    expect(results.filter((result) => result.isSome())).toHaveLength(1);
  });

  it('lets MongoDB remove an attempt once it expired (TTL index)', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => index.key['expiresAt'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
  });
});
