import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Model } from 'mongoose';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { MongoRateLimiter, RateLimitWindowSchema } from '../../../../shared/infrastructure/mongo-rate-limiter.js';
import type { Clock } from '../../../../shared/kernel/clock.js';
import type { RateLimitWindowDoc } from '../../../../shared/infrastructure/mongo-rate-limiter.js';
import { MongoMcpActionRateLimit } from '../mongo-mcp-action-rate-limit.js';
import { MongoMcpReplyRateLimit } from '../mongo-mcp-reply-rate-limit.js';

let db: TestDatabase;
let windows: Model<RateLimitWindowDoc>;
beforeAll(async () => {
  db = await openTestDatabase();
  windows = db.directory.model<RateLimitWindowDoc>('RateLimitWindow', RateLimitWindowSchema);
  await windows.init();
});
afterAll(async () => {
  await db.close();
});

/** Built like McpModule builds it: a `MongoRateLimiter` over the shared windows for each call. */
const actionLimit = (clock: Clock, perHour: () => Promise<number>) => new MongoMcpActionRateLimit((options) => new MongoRateLimiter(windows, clock, options), { perHour });

const ada = { tenantId: 'tenant-1', agentId: 'agent-ada' };
const grace = { tenantId: 'tenant-1', agentId: 'agent-grace' };

/** ADR-0156 §10: modifications per agent per hour, counted in Mongo, with the limit read on every call and a counter of its own. */
describe('MongoMcpActionRateLimit', () => {
  it('lets an agent modify up to the limit of the hour and says when to retry after it, apart from another agent', async () => {
    const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
    const limit = actionLimit(clock, () => Promise.resolve(2));

    expect((await limit.consume(ada)).allowed).toBe(true);
    expect((await limit.consume(ada)).allowed).toBe(true);
    clock.advance({ minutes: 10 });
    expect(await limit.consume(ada)).toEqual({ allowed: false, retryAfterSeconds: 50 * 60 });
    expect((await limit.consume(grace)).allowed).toBe(true);
  });

  it('gives a unit back on refund', async () => {
    const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
    const limit = actionLimit(clock, () => Promise.resolve(1));
    const other = { tenantId: 'tenant-1', agentId: 'agent-refund' };

    expect((await limit.consume(other)).allowed).toBe(true);
    await limit.refund(other);
    expect((await limit.consume(other)).allowed).toBe(true);
    expect((await limit.consume(other)).allowed).toBe(false);
  });

  it('applies a change of the setting from the next call, and what was already counted keeps counting', async () => {
    const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
    let perHour = 3;
    const limit = actionLimit(clock, () => Promise.resolve(perHour));
    const agent = { tenantId: 'tenant-1', agentId: 'agent-change' };

    await limit.consume(agent);
    await limit.consume(agent);
    perHour = 2;
    expect((await limit.consume(agent)).allowed).toBe(false);
    perHour = 5;
    expect((await limit.consume(agent)).allowed).toBe(true);
  });

  it('is separate from the reply counter of the same agent', async () => {
    const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
    const actions = actionLimit(clock, () => Promise.resolve(1));
    const replies = new MongoMcpReplyRateLimit((options) => new MongoRateLimiter(windows, clock, options), { perHour: () => Promise.resolve(1) });
    const agent = { tenantId: 'tenant-1', agentId: 'agent-both' };

    expect((await actions.consume(agent)).allowed).toBe(true);
    expect((await actions.consume(agent)).allowed).toBe(false);
    expect((await replies.consume(agent)).allowed).toBe(true); // the reply unit is untouched by the modifications
  });

  it('keeps no agent id in the clear', async () => {
    const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
    await actionLimit(clock, () => Promise.resolve(1)).consume({ tenantId: 'tenant-1', agentId: 'agent-secret-id' });
    expect(JSON.stringify(await windows.find({}).lean().exec())).not.toContain('agent-secret-id');
  });
});
