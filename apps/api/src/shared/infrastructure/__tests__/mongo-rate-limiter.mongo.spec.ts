import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Model } from 'mongoose';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { MongoRateLimiter, RateLimitWindowSchema } from '../mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../mongo-rate-limiter.js';
import { rateLimiterContract } from './rate-limiter.contract.js';

let db: TestDatabase;
let windows: Model<RateLimitWindowDoc>;
let limiters = 0;
beforeAll(async () => {
  db = await openTestDatabase();
  windows = db.directory.model<RateLimitWindowDoc>('RateLimitWindow', RateLimitWindowSchema);
  await windows.init();
});
afterAll(async () => {
  await db.close();
});

// Each test a limiter of its own name: the windows of one never count for another.
describe('MongoRateLimiter', () => rateLimiterContract((clock, options) => Promise.resolve(new MongoRateLimiter(windows, clock, { name: `contract-${(limiters += 1)}`, ...options }))));

describe('MongoRateLimiter, shared by the replicas (ADR-0103 §8)', () => {
  it('counts one window for two instances over the same collection, as two replicas would', async () => {
    const clock = new FakeClock(new Date('2026-11-08T12:00:00.000Z'));
    const [a, b] = [new MongoRateLimiter(windows, clock, { name: 'shared', limit: 4, windowSeconds: 60 }), new MongoRateLimiter(windows, clock, { name: 'shared', limit: 4, windowSeconds: 60 })];
    const outcomes = await Promise.all(Array.from({ length: 10 }, (_, index) => (index % 2 === 0 ? a : b).consume('agent-1')));
    expect(outcomes.filter((outcome) => outcome.allowed)).toHaveLength(4);
    expect((await new MongoRateLimiter(windows, clock, { name: 'other', limit: 4, windowSeconds: 60 }).consume('agent-1')).allowed).toBe(true);
  });

  it('keeps no key in the clear, and lets Mongo drop a window once it is over (TTL on endsAt)', async () => {
    const clock = new FakeClock(new Date('2026-11-08T12:00:00.000Z'));
    await new MongoRateLimiter(windows, clock, { name: 'private', limit: 1, windowSeconds: 60 }).consume('metadata:203.0.113.0');
    expect(JSON.stringify(await windows.find({}).lean().exec())).not.toContain('203.0.113');
    const ttl = (await windows.collection.indexes()).find((index) => index.key['endsAt'] === 1);
    expect(ttl?.expireAfterSeconds).toBe(0);
  });
});

/**
 * A store that fails (Mongo unreachable, a timeout) is unavailable infrastructure, never a decision: the fault propagates, so the request fails with the rest of
 * the API's faults and is never let through uncounted (fail closed). Only the duplicate key of two first requests racing is retried.
 */
describe('MongoRateLimiter when its store fails', () => {
  const failing = (fault: Error): Model<RateLimitWindowDoc> =>
    ({ findOneAndUpdate: () => ({ lean: () => ({ exec: () => Promise.reject(fault) }) }) }) as unknown as Model<RateLimitWindowDoc>;

  it('propagates the fault instead of allowing the request', async () => {
    const fault = new Error('connection closed');
    const limiter = new MongoRateLimiter(failing(fault), new FakeClock(new Date('2026-11-08T12:00:00.000Z')), { name: 'down', limit: 4, windowSeconds: 60 });

    await expect(limiter.consume('agent-1')).rejects.toBe(fault);
  });
});
