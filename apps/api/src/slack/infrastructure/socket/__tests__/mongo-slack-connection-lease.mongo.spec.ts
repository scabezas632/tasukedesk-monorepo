import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { MongoSlackConnectionLease, SLACK_CONNECTION_LEASE_COLLECTION } from '../mongo-slack-connection-lease.js';

const T0 = new Date('2026-10-13T12:00:00.000Z');
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);
const TTL = 60_000;

/** ADR-0054 §4 on a real replica set: one holder at a time, renewed by its holder, taken over once it expires. */
describe('MongoSlackConnectionLease', () => {
  let db: TestDatabase;
  let lease: MongoSlackConnectionLease;

  beforeAll(async () => {
    db = await openTestDatabase();
    lease = new MongoSlackConnectionLease(db.directory);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.directory.collection(SLACK_CONNECTION_LEASE_COLLECTION).deleteMany({});
  });

  it('is taken by the first replica and refused to another one while it lasts', async () => {
    expect(await lease.acquire('a', T0, TTL)).toBe(true);
    expect(await lease.acquire('b', at(30), TTL)).toBe(false);
  });

  it('is renewed by its holder, which keeps the others out for another 60 s', async () => {
    await lease.acquire('a', T0, TTL);
    expect(await lease.acquire('a', at(50), TTL)).toBe(true);

    expect(await lease.acquire('b', at(100), TTL)).toBe(false);
    expect(await lease.acquire('b', at(110), TTL)).toBe(true);
  });

  it('is taken over once its holder stopped renewing it, and the old holder then finds it lost', async () => {
    await lease.acquire('a', T0, TTL);

    expect(await lease.acquire('b', at(60), TTL)).toBe(true);
    expect(await lease.acquire('a', at(61), TTL)).toBe(false);
  });

  it('is freed by its holder only', async () => {
    await lease.acquire('a', T0, TTL);

    await lease.release('b');
    expect(await lease.acquire('b', at(1), TTL)).toBe(false);
    await lease.release('a');
    expect(await lease.acquire('b', at(2), TTL)).toBe(true);
  });

  it('lets exactly one of several replicas racing for a free lease win', async () => {
    const outcomes = await Promise.all(['a', 'b', 'c', 'd'].map((holder) => lease.acquire(holder, T0, TTL)));

    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(await db.directory.collection(SLACK_CONNECTION_LEASE_COLLECTION).countDocuments()).toBe(1);
  });
});
