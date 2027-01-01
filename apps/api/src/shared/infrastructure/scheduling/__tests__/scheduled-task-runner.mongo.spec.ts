import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../application/permanent-handler-error.js';
import { TaskOutcome } from '../../../application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../../application/scheduler.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import { TenantLocationError } from '../../persistence/tenant-models.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { FINISHED_TASK_RETENTION_MS, ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry, TaskRegistrySealedError } from '../scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../scheduled-task-runner.js';
import type { SchedulerRunnerConfig, TaskLocations } from '../scheduled-task-runner.js';

/** A promise a test resolves by hand: a handler that is "still running" until the test says otherwise. */
function latch(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** "It happens", not "it happens fast": the timeout only ends a hang (see eventing.e2e-spec). */
const EVENTUALLY = { timeout: 20_000, interval: 10 } as const;

describe('ScheduledTaskRunner', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  let registry: ScheduledTaskHandlerRegistry;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();
  const config: SchedulerRunnerConfig = { pollIntervalMs: 10, concurrency: 4, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 };
  let logs: string[];

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await model.init();
    scheduler = new MongoScheduler(new TenantScopedCollection(model, tenants), clock, new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    clock.advance({ minutes: 10 });
    registry = new ScheduledTaskHandlerRegistry();
    logs = [];
    for (const level of ['error', 'warn', 'log', 'debug'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeRunner = (workerId = 'worker-1', overrides: Partial<SchedulerRunnerConfig> = {}, locations: TaskLocations = singleTaskStore(model)) =>
    new ScheduledTaskRunner(locations, registry, tenants, clock, { ...config, ...overrides }, { workerId });
  const due = (overrides: Partial<ScheduleTask> = {}, tenantId: TenantId = TEST_TENANT_ID) =>
    tenants.run(tenantId, async () => (await scheduler.schedule({ type: 'test.ping', payload: { mailboxId: 'm-1' }, runAt: clock.now(), ...overrides })).id);
  const stored = async (id: string): Promise<ScheduledTaskDoc> => {
    const doc = await model.findById(toBinary(id)).lean<ScheduledTaskDoc>();
    if (doc === null) throw new Error('task not found');
    return doc;
  };
  const later = (ms: number): Date => new Date(clock.now().getTime() + ms);
  const register = (handle: ScheduledTaskHandler['handle'], overrides: Partial<ScheduledTaskHandler> = {}): void => registry.register({ type: 'test.ping', handle, ...overrides });

  it('runs a due task inside its tenant and completes it', async () => {
    const runs: Array<[ScheduledTaskRun, TenantId]> = [];
    register((run) => {
      runs.push([run, tenants.current()]);
      return Promise.resolve(TaskOutcome.completed());
    });
    const runAt = clock.now();
    const id = await due({ dedupeKey: 'poll:m-1', runAt });

    expect(await makeRunner().runDue()).toBe(1);

    expect(runs).toEqual([[{ id, type: 'test.ping', tenantId: TEST_TENANT_ID, payload: { mailboxId: 'm-1' }, attempt: 1, runAt }, TEST_TENANT_ID]]);
    const doc = await stored(id);
    expect(doc).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1, leaseUntil: null, finishedAt: clock.now(), purgeAt: later(FINISHED_TASK_RETENTION_MS) });
    expect(doc).not.toHaveProperty('dedupeKey');
  });

  it('leaves a task alone until it is due', async () => {
    const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
    register(handle);
    const id = await due({ runAt: later(30_000) });

    expect(await makeRunner().runDue()).toBe(0);
    clock.advance({ seconds: 30 });
    expect(await makeRunner().runDue()).toBe(1);

    expect(handle).toHaveBeenCalledOnce();
    expect((await stored(id)).status).toBe(ScheduledTaskStatus.COMPLETED);
  });

  it('runs each task in its own tenant, and itself in none', async () => {
    const seen: TenantId[] = [];
    register(() => Promise.resolve(void seen.push(tenants.current())).then(() => TaskOutcome.completed()));
    await due({}, TEST_TENANT_ID);
    await due({}, OTHER_TENANT_ID);

    await makeRunner('worker-1', { concurrency: 1 }).runDue();

    expect(seen.sort()).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID].sort());
    expect(() => tenants.current()).toThrow();
  });

  describe('retries', () => {
    it('retries a failed run after the delay of the default policy, then fails it for good on the fourth attempt', async () => {
      register(() => Promise.reject(new Error('provider down')));
      const id = await due({ dedupeKey: 'deliver:r-1' });

      for (const [attempt, delay] of [[1, 60_000], [2, 300_000], [3, 900_000]] as const) {
        expect(await makeRunner().runDue()).toBe(1);
        expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: attempt, runAt: later(delay), claimedBy: null, leaseUntil: null, lastError: { name: 'Error' }, dedupeKey: 'deliver:r-1' });
        clock.advance({ milliseconds: delay });
      }
      expect(await makeRunner().runDue()).toBe(1);

      const doc = await stored(id);
      expect(doc).toMatchObject({ status: ScheduledTaskStatus.FAILED, attempts: 4, finishedAt: clock.now(), lastError: { name: 'Error' } });
      expect(doc).not.toHaveProperty('dedupeKey'); // the key is free for a new task
      expect(doc).not.toHaveProperty('purgeAt'); // a failed task is kept
      expect(logs.some((line) => line.startsWith(`scheduled_task_failed taskId=${id} type=test.ping attempt=4 error=Error`))).toBe(true);
    });

    it('follows the retry policy of the task type', async () => {
      register(() => Promise.reject(new Error('provider down')), { retry: { maxAttempts: 2, delaysMs: [1000] } });
      const id = await due();

      await makeRunner().runDue();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, runAt: later(1000) });
      clock.advance({ seconds: 1 });
      await makeRunner().runDue();

      expect((await stored(id)).status).toBe(ScheduledTaskStatus.FAILED);
    });

    it('retries at the instant the handler asked for (a provider Retry-After)', async () => {
      register(() => Promise.resolve(TaskOutcome.retry(later(42_000))));
      const id = await due();

      await makeRunner().runDue();

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 1, runAt: later(42_000), lastError: { name: 'RetryRequested' } });
    });

    it('fails a task at once when its handler says no retry can help', async () => {
      register(() => Promise.reject(new PermanentHandlerError('recipient refused', 'RECIPIENT_REFUSED')));
      const id = await due();

      await makeRunner().runDue();

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.FAILED, attempts: 1, lastError: { name: 'PermanentHandlerError', code: 'RECIPIENT_REFUSED' } });
    });

    it('treats an outcome it cannot read as a failed run', async () => {
      register(() => Promise.resolve(TaskOutcome.rescheduled(new Date(Number.NaN))));
      const id = await due();

      await makeRunner().runDue();

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 1, lastError: { name: 'InvalidTaskOutcome' } });
    });

    it('never logs the payload of a task', async () => {
      register(() => Promise.reject(new Error('CANARY-MESSAGE')));
      const id = await due({ payload: { contact: 'canary-1@example.test' } });

      await makeRunner().runDue();

      expect(logs.some((line) => line.includes(id))).toBe(true);
      expect(logs.filter((line) => line.includes('canary-1@example.test') || line.includes('CANARY-MESSAGE'))).toEqual([]);
    });
  });

  it('fails a task of a type no handler is registered for, saying so in the log', async () => {
    const id = await due({ type: 'test.orphan' });

    await makeRunner().runDue();

    expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.FAILED, lastError: { name: 'UnknownTaskType' } });
    expect(logs).toContainEqual(expect.stringMatching(new RegExp(`^scheduled_task_failed taskId=${id} type=test\\.orphan attempt=1 error=UnknownTaskType`)));
  });

  describe('recurring tasks', () => {
    it('runs a rescheduled task again at its next instant, with fresh attempts and the same key', async () => {
      let runs = 0;
      register(() => Promise.resolve(TaskOutcome.rescheduled(later(15_000))).finally(() => (runs += 1)));
      const id = await due({ dedupeKey: 'poll:m-1' });

      await makeRunner().runDue();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, runAt: later(15_000), dedupeKey: 'poll:m-1', claimedBy: null, leaseUntil: null });
      expect(await makeRunner().runDue()).toBe(0);
      clock.advance({ seconds: 15 });
      await makeRunner().runDue();

      expect(runs).toBe(2);
      expect(await tenants.run(TEST_TENANT_ID, () => scheduler.schedule({ type: 'test.ping', payload: {}, runAt: clock.now(), dedupeKey: 'poll:m-1' }))).toEqual({ id, created: false });
    });

    it('hands the next run what this one says, and what it had when it says nothing or something that is no payload', async () => {
      const seen: unknown[] = [];
      const answers = [TaskOutcome.rescheduled(clock.now(), { begun: ['a'] }), TaskOutcome.rescheduled(clock.now()), { ...TaskOutcome.rescheduled(clock.now()), payload: ['a'] } as never, TaskOutcome.completed()];
      register(({ payload }) => {
        seen.push(payload);
        return Promise.resolve(answers[seen.length - 1] ?? TaskOutcome.completed());
      });
      const id = await due({ payload: { begun: [] } });

      await makeRunner().runDue();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, lastError: { name: 'InvalidTaskOutcome' } });
      clock.advance({ minutes: 1 });
      await makeRunner().runDue();

      expect(seen).toEqual([{ begun: [] }, { begun: ['a'] }, { begun: ['a'] }, { begun: ['a'] }]);
    });

    it('keeps one instance per key while it runs: scheduling the key again meanwhile answers the running one', async () => {
      const running = latch();
      const release = latch();
      register(async () => {
        running.open();
        await release.promise;
        return TaskOutcome.rescheduled(later(15_000));
      });
      const id = await due({ dedupeKey: 'poll:m-1' });

      const run = makeRunner().runDue();
      await running.promise;
      const again = await tenants.run(TEST_TENANT_ID, () => scheduler.schedule({ type: 'test.ping', payload: {}, runAt: clock.now(), dedupeKey: 'poll:m-1' }));
      release.open();
      await run;

      expect(again).toEqual({ id, created: false });
      expect(await model.countDocuments()).toBe(1);
    });
  });

  describe('pause (deferred)', () => {
    it('defers a task without spending an attempt, however many times', async () => {
      register(() => Promise.resolve(TaskOutcome.deferred(later(60_000))));
      const id = await due();

      for (let pause = 0; pause < 6; pause += 1) {
        expect(await makeRunner().runDue()).toBe(1);
        expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, runAt: later(60_000) });
        clock.advance({ minutes: 1 });
      }
    });

    it('tells each run since when the task has been pausing, until a run that does not pause', async () => {
      const seen: Array<Date | undefined> = [];
      const outcomes = [() => TaskOutcome.deferred(later(1)), () => TaskOutcome.deferred(later(1)), () => TaskOutcome.retry(later(1)), () => TaskOutcome.deferred(later(1)), () => TaskOutcome.completed()];
      register((run) => {
        seen.push(run.deferredSince);
        return Promise.resolve((outcomes.shift() ?? TaskOutcome.completed)());
      });
      const id = await due();
      const starts: Date[] = [];

      for (let run = 0; run < 5; run += 1) {
        starts.push(clock.now());
        await makeRunner().runDue();
        clock.advance({ seconds: 1 });
      }

      // Paused at the first run and again at the second: both pauses count from the first. A retry ends the streak; the next pause starts a new one.
      expect(seen).toEqual([undefined, starts[0], starts[0], undefined, starts[3]]);
      expect(await stored(id)).not.toHaveProperty('deferredSince');
    });

    it('still counts the failures around the pauses', async () => {
      // Each run answers in turn, at the instant of that run: due again only after the clock moves.
      const outcomes = [() => TaskOutcome.retry(), () => TaskOutcome.deferred(later(1)), () => TaskOutcome.deferred(later(1)), () => TaskOutcome.retry()];
      register(() => Promise.resolve((outcomes.shift() ?? TaskOutcome.completed)()), { retry: { maxAttempts: 3, delaysMs: [1] } });
      const id = await due();

      for (let run = 0; run < 4; run += 1) {
        await makeRunner().runDue();
        clock.advance({ seconds: 1 });
      }

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 2 });
    });
  });

  describe('leases', () => {
    it('reclaims a task whose worker died once its lease expired, and not before', async () => {
      register(() => Promise.resolve(TaskOutcome.completed()));
      const id = await due();
      await model.updateOne({ _id: toBinary(id) }, { $set: { status: ScheduledTaskStatus.RUNNING, claimedBy: 'dead-worker', leaseUntil: later(30_000), attempts: 1 } });

      expect(await makeRunner().runDue()).toBe(0);
      clock.advance({ seconds: 30 });
      expect(await makeRunner().runDue()).toBe(1);

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 2, claimedBy: 'worker-1' });
    });

    it('fails, without running it again, a task whose worker died on its last allowed attempt', async () => {
      const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
      register(handle, { retry: { maxAttempts: 2, delaysMs: [] } });
      const id = await due();
      await model.updateOne({ _id: toBinary(id) }, { $set: { status: ScheduledTaskStatus.RUNNING, claimedBy: 'dead-worker', leaseUntil: clock.now(), attempts: 2 } });

      await makeRunner().runDue();

      expect(handle).not.toHaveBeenCalled();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.FAILED, lastError: { name: 'LeaseExpired', code: 'MAX_ATTEMPTS_EXHAUSTED' } });
    });

    it('keeps the lease of a long run alive, so no other runner starts it meanwhile', async () => {
      const running = latch();
      const release = latch();
      const handle = vi.fn(async () => {
        running.open();
        await release.promise;
        return TaskOutcome.completed();
      });
      register(handle);
      const id = await due();

      const first = makeRunner('worker-1', { leaseMs: 1000, heartbeatMs: 10 }).runDue();
      await running.promise;
      clock.advance({ seconds: 5 }); // the first lease is long gone by the clock: only a renewal keeps the task
      await vi.waitFor(async () => expect((await stored(id)).leaseUntil?.getTime()).toBeGreaterThan(clock.now().getTime()), EVENTUALLY);

      expect(await makeRunner('worker-2', { leaseMs: 1000 }).runDue()).toBe(0);
      release.open();
      await first;
      expect(handle).toHaveBeenCalledOnce();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, claimedBy: 'worker-1' });
    });
  });

  describe('concurrency', () => {
    it('never runs a task twice, nor twice at once, when several runners claim at the same time', async () => {
      const active = new Map<string, number>();
      const runsOf = new Map<string, number>();
      let overlap = false;
      register(async (run) => {
        active.set(run.id, (active.get(run.id) ?? 0) + 1);
        if ((active.get(run.id) ?? 0) > 1) overlap = true;
        runsOf.set(run.id, (runsOf.get(run.id) ?? 0) + 1);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active.set(run.id, (active.get(run.id) ?? 1) - 1);
        return TaskOutcome.completed();
      });
      const ids = await Promise.all(Array.from({ length: 24 }, () => due()));

      const handled = await Promise.all(['worker-1', 'worker-2', 'worker-3'].map((worker) => makeRunner(worker).runDue()));

      expect(handled.reduce((sum, n) => sum + n, 0)).toBe(24);
      expect(overlap).toBe(false);
      expect([...runsOf.values()].every((runs) => runs === 1)).toBe(true);
      expect(new Set(runsOf.keys())).toEqual(new Set(ids));
    });

    // ADR-0079 §9: a type with its own cap (the Zendesk import) never takes more lanes of this process than the cap, and leaves the others to other types.
    it('runs at most the cap of a type at once, while the other lanes run tasks of other types', async () => {
      let capped = 0;
      let cappedPeak = 0;
      let others = 0;
      const ran: string[] = [];
      registry.register({
        type: 'test.capped',
        concurrency: 1,
        handle: async () => {
          capped += 1;
          cappedPeak = Math.max(cappedPeak, capped);
          ran.push('capped');
          // Holds until the other type ran beside it (or none is left), so a second capped run would have had every chance to start.
          await vi.waitFor(() => expect(others).toBe(2), EVENTUALLY);
          capped -= 1;
          return TaskOutcome.completed();
        },
      });
      register(() => {
        others += 1;
        ran.push('other');
        return Promise.resolve(TaskOutcome.completed());
      });
      const cappedIds = await Promise.all(Array.from({ length: 3 }, () => due({ type: 'test.capped' })));
      await due();
      await due();

      expect(await makeRunner('worker-1', { concurrency: 4 }).runDue()).toBe(5);

      expect(cappedPeak).toBe(1);
      expect(ran.filter((kind) => kind === 'capped')).toHaveLength(3);
      for (const id of cappedIds) expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1 });
    });

    it('gives back a capped task two lanes claimed at once, its attempt returned, and leaves the full type out of the next claim', async () => {
      const claims: Array<Record<string, unknown>> = [];
      const excludesCapped = (filter: Record<string, unknown>): boolean => JSON.stringify(filter['type'] ?? null) === JSON.stringify({ $nin: ['test.capped'] });
      // The first two claims are held until both were asked, so both lanes claim a capped task before either takes its place: the race, made certain.
      const bothAsked = latch();
      const findOneAndUpdate = model.findOneAndUpdate.bind(model);
      vi.spyOn(model, 'findOneAndUpdate').mockImplementation(((filter: Record<string, unknown>, update: unknown, options: unknown) => {
        claims.push(filter);
        const nth = claims.length;
        if (nth === 2) bothAsked.open();
        const query = findOneAndUpdate(filter, update as never, options as never);
        return { exec: async () => (nth <= 2 ? bothAsked.promise.then(() => query.exec()) : query.exec()) };
      }) as never);
      let running = 0;
      let peak = 0;
      registry.register({
        type: 'test.capped',
        concurrency: 1,
        handle: async () => {
          running += 1;
          peak = Math.max(peak, running);
          // Holds until the lane that lost the race claimed again: that claim must have left the full type out.
          await vi.waitFor(() => expect(claims.some(excludesCapped)).toBe(true), EVENTUALLY);
          running -= 1;
          return TaskOutcome.completed();
        },
      });
      const ids = await Promise.all(Array.from({ length: 2 }, () => due({ type: 'test.capped' })));

      // Both run in the pass: the one given back is claimed again once the first run released its place.
      expect(await makeRunner('worker-1', { concurrency: 2 }).runDue()).toBe(2);

      expect(peak).toBe(1);
      expect(claims.slice(0, 2).some(excludesCapped)).toBe(false);
      // One attempt each: the claim that found the type full gave its attempt back.
      for (const id of ids) expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1 });
    });

    it('releases the place of a capped type whatever its run ended with, so the next task of the type runs in the same pass', async () => {
      const ran: unknown[] = [];
      registry.register({
        type: 'test.capped',
        concurrency: 1,
        handle: (run) => {
          ran.push(run.payload['n']);
          return run.payload['n'] === 1 ? Promise.reject(new Error('transient')) : Promise.resolve(TaskOutcome.completed());
        },
      });
      const first = await due({ type: 'test.capped', payload: { n: 1 } });
      clock.advance({ seconds: 1 });
      const second = await due({ type: 'test.capped', payload: { n: 2 } });

      expect(await makeRunner('worker-1', { concurrency: 1 }).runDue()).toBe(2);

      expect(ran).toEqual([1, 2]);
      expect(await stored(first)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 1 }); // retried later by its policy
      expect(await stored(second)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED });
    });

    it('runs at most `concurrency` tasks at once', async () => {
      let active = 0;
      let peak = 0;
      let started = 0;
      register(async () => {
        active += 1;
        started += 1;
        peak = Math.max(peak, active);
        // Each run holds until a second one runs beside it (or none is left to start): the peak never depends on how fast the store answers a claim.
        await vi.waitFor(() => expect(active >= 2 || started === 8).toBe(true), EVENTUALLY);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return TaskOutcome.completed();
      });
      await Promise.all(Array.from({ length: 8 }, () => due()));

      expect(await makeRunner('worker-1', { concurrency: 2 }).runDue()).toBe(8);

      expect(peak).toBe(2);
    });
  });

  // The updates of one Slack thread must post in the order they happened, even when they are due at the same instant and several lanes claim at once.
  describe('sequences', () => {
    const inSequence = (key: string, position: string, overrides: Partial<ScheduleTask> = {}, tenantId: TenantId = TEST_TENANT_ID) =>
      due({ payload: { position }, sequence: { key, position }, ...overrides }, tenantId);

    it('runs the tasks of one sequence one at a time and in their order, even when they are due together and were scheduled out of order', async () => {
      const order: unknown[] = [];
      let active = 0;
      let peak = 0;
      register(async (run) => {
        active += 1;
        peak = Math.max(peak, active);
        order.push(run.payload.position);
        await new Promise((resolve) => setTimeout(resolve, 20)); // long enough for every other lane to claim beside it
        active -= 1;
        return TaskOutcome.completed();
      });
      for (const position of ['3', '2', '1']) await inSequence('thread:t-1', position);

      expect(await makeRunner('worker-1', { concurrency: 4 }).runDue()).toBe(3);

      expect(order).toEqual(['1', '2', '3']);
      expect(peak).toBe(1);
    });

    it('keeps a later task of a sequence waiting while an earlier one is not done, without spending its attempts', async () => {
      const order: unknown[] = [];
      register((run) => Promise.resolve(void order.push(run.payload.position)).then(() => TaskOutcome.completed()));
      await inSequence('thread:t-1', '1', { runAt: later(30_000) });
      const second = await inSequence('thread:t-1', '2');

      expect(await makeRunner().runDue()).toBe(0);
      expect(await stored(second)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, claimedBy: null, leaseUntil: null });

      clock.advance({ seconds: 30 });
      expect(await makeRunner().runDue()).toBe(2);
      expect(order).toEqual(['1', '2']);
    });

    it('runs different sequences side by side, and a sequence of another tenant never holds one back', async () => {
      let active = 0;
      register(async () => {
        active += 1;
        // Each run holds until another runs beside it: two sequences that waited on each other would hang here.
        await vi.waitFor(() => expect(active).toBeGreaterThanOrEqual(2), EVENTUALLY);
        active -= 1;
        return TaskOutcome.completed();
      });
      await inSequence('thread:t-1', '1');
      await inSequence('thread:t-2', '1');
      await inSequence('thread:t-3', '0', { runAt: later(30_000) }, OTHER_TENANT_ID);
      await inSequence('thread:t-3', '1');
      await inSequence('thread:t-3', '1', { runAt: later(30_000) }, OTHER_TENANT_ID);

      expect(await makeRunner('worker-1', { concurrency: 3 }).runDue()).toBe(3);
    });

    it('lets the next task of a sequence run once an earlier one failed for good', async () => {
      const order: unknown[] = [];
      register((run) => {
        order.push(run.payload.position);
        return run.payload.position === '1' ? Promise.reject(new PermanentHandlerError('never', 'NEVER')) : Promise.resolve(TaskOutcome.completed());
      });
      await inSequence('thread:t-1', '2');
      const first = await inSequence('thread:t-1', '1');

      expect(await makeRunner().runDue()).toBe(2);

      expect(order).toEqual(['1', '2']);
      expect((await stored(first)).status).toBe(ScheduledTaskStatus.FAILED);
    });

    it('gives a claimed task back with its attempt when the look for an earlier task of its sequence fails, and runs it on the next pass', async () => {
      const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
      register(handle);
      const id = await inSequence('thread:t-1', '1');
      vi.spyOn(model, 'exists').mockImplementationOnce((() => ({ exec: () => Promise.reject(Object.assign(new Error('primary stepped down'), { name: 'MongoNetworkError' })) })) as never);

      // One lane: another lane of the same pass could claim the task again as soon as it is given back (which is fine, and not what this checks).
      expect(await makeRunner('worker-1', { concurrency: 1 }).runDue()).toBe(0);

      expect(handle).not.toHaveBeenCalled();
      // Not left RUNNING until its lease runs out, and no attempt spent: the check failed, the task never ran.
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, claimedBy: null, leaseUntil: null });
      expect(logs).toContainEqual(expect.stringMatching(/^scheduled_task_sequence_check_failed taskId=\S+ type=test\.ping attempt=1 .*error=MongoNetworkError/));

      expect(await makeRunner().runDue()).toBe(1);
      expect(handle).toHaveBeenCalledOnce();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1 });
    });
  });

  it('tells a store that could not record the outcome apart from a failed run: the run is not counted as a failure nor retried by it', async () => {
    const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
    register(handle);
    const id = await due();
    const original = model.updateOne.bind(model);
    vi.spyOn(model, 'updateOne').mockImplementationOnce((() => ({ exec: () => Promise.reject(Object.assign(new Error('primary stepped down'), { name: 'MongoNetworkError' })) })) as never);

    await makeRunner().runDue();

    expect(handle).toHaveBeenCalledOnce();
    expect(logs).toContainEqual(expect.stringMatching(/^scheduled_task_record_failed .*error=MongoNetworkError/));
    expect(logs.some((line) => line.startsWith('scheduled_task_retry_scheduled'))).toBe(false);
    // The claim is left as it was: its lease runs out and the task runs again (at least once), never as a failed run.
    expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.RUNNING, attempts: 1, lastError: null });
    void original;
  });

  describe('tenant locations (ADR-0030 §2)', () => {
    let own: Model<ScheduledTaskDoc>;
    beforeAll(async () => {
      own = db.connection.useDb(`${db.dbName}_own`, { useCache: true }).model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
      await own.init();
    });
    afterAll(async () => {
      await own.db.dropDatabase();
    });
    beforeEach(async () => {
      await own.deleteMany({});
    });

    /** TEST_TENANT_ID lives in the shared database, OTHER_TENANT_ID in one of its own. */
    const located = (tasksAt: TaskLocations['tasksAt'] = (location) => Promise.resolve(location === 'SHARED' ? model : own)): TaskLocations => ({
      all: () => Promise.resolve(['SHARED', 'DATABASE:own']),
      tasksAt,
      locationOf: (tenantId) => Promise.resolve(tenantId === OTHER_TENANT_ID ? 'DATABASE:own' : 'SHARED'),
    });
    const inOwn = (tenantId: TenantId) =>
      tenants.run(tenantId, async () => (await new MongoScheduler(new TenantScopedCollection(own, tenants), clock, new FakeIdGenerator()).schedule({ type: 'test.ping', payload: {}, runAt: clock.now() })).id);

    it('serves the tasks of every location', async () => {
      const seen: TenantId[] = [];
      register(() => Promise.resolve(void seen.push(tenants.current())).then(() => TaskOutcome.completed()));
      await due({}, TEST_TENANT_ID);
      await inOwn(OTHER_TENANT_ID);

      expect(await makeRunner('worker-1', {}, located()).runDue()).toBe(2);

      expect(seen.sort()).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID].sort());
    });

    it('fails, without running it, a task found outside the location of its tenant', async () => {
      const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
      register(handle);
      const stray = await inOwn(TEST_TENANT_ID); // TEST_TENANT_ID lives in the shared database

      await makeRunner('worker-1', {}, located()).runDue();

      expect(handle).not.toHaveBeenCalled();
      expect(await own.findById(toBinary(stray)).lean()).toMatchObject({ status: ScheduledTaskStatus.FAILED, lastError: { name: 'TenantIsolationError' } });
    });

    it('pauses, without spending an attempt or running it, a task whose tenant location cannot be looked up for now, and runs it once it can', async () => {
      const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
      register(handle);
      const id = await due({}, TEST_TENANT_ID);
      let directoryDown = true;
      const blipping: TaskLocations = {
        ...located(),
        locationOf: () => (directoryDown ? Promise.reject(Object.assign(new Error('connection reset'), { name: 'MongoNetworkError' })) : Promise.resolve('SHARED')),
      };

      await makeRunner('worker-1', {}, blipping).runDue();

      expect(handle).not.toHaveBeenCalled();
      const paused = await stored(id);
      expect(paused).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, claimedBy: null, leaseUntil: null });
      expect(paused.runAt.getTime()).toBeGreaterThan(clock.now().getTime());
      expect(logs).toContainEqual(expect.stringMatching(/^scheduled_task_location_unavailable .*error=MongoNetworkError/));

      directoryDown = false;
      clock.advance({ minutes: 5 });
      await makeRunner('worker-1', {}, blipping).runDue();

      expect(handle).toHaveBeenCalledOnce();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1 });
    });

    it('backs off while the directory stays down: 30 s doubling to at most 10 minutes, and starts over once the lookup works', async () => {
      register(() => Promise.resolve(TaskOutcome.retry()));
      const id = await due({}, TEST_TENANT_ID);
      let directoryDown = true;
      const blipping: TaskLocations = {
        ...located(),
        locationOf: () => (directoryDown ? Promise.reject(Object.assign(new Error('connection reset'), { name: 'MongoNetworkError' })) : Promise.resolve('SHARED')),
      };
      const waits: number[] = [];
      for (let pause = 0; pause < 7; pause += 1) {
        await makeRunner('worker-1', {}, blipping).runDue();
        const paused = await stored(id);
        waits.push(paused.runAt.getTime() - clock.now().getTime());
        clock.advance({ milliseconds: paused.runAt.getTime() - clock.now().getTime() });
      }
      expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
      expect((await stored(id)).attempts).toBe(0); // no pause spent an attempt

      directoryDown = false;
      await makeRunner('worker-1', {}, blipping).runDue(); // the handler runs (and asks for a retry)
      directoryDown = true;
      clock.advance({ minutes: 2 });
      await makeRunner('worker-1', {}, blipping).runDue();
      expect((await stored(id)).runAt.getTime() - clock.now().getTime()).toBe(30_000); // a new blip starts over
    });

    it('fails, without running it, a task whose tenant the directory does not know', async () => {
      const handle = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
      register(handle);
      const id = await due({}, TEST_TENANT_ID);
      const unknown: TaskLocations = { ...located(), locationOf: () => Promise.reject(new TenantLocationError('The tenant in context has no data location in the directory')) };

      await makeRunner('worker-1', {}, unknown).runDue();

      expect(handle).not.toHaveBeenCalled();
      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.FAILED, lastError: { name: 'TenantLocationError' } });
    });

    it('keeps serving the other locations when one cannot be served', async () => {
      register(() => Promise.resolve(TaskOutcome.completed()));
      const id = await due({}, TEST_TENANT_ID);
      const broken = located((location) => (location === 'SHARED' ? Promise.resolve(model) : Promise.reject(new Error('database down'))));

      expect(await makeRunner('worker-1', {}, broken).runDue()).toBe(1);

      expect((await stored(id)).status).toBe(ScheduledTaskStatus.COMPLETED);
      expect(logs).toContainEqual(expect.stringMatching(/^scheduler_location_failed error=Error/));
    });
  });

  describe('lifecycle', () => {
    it('polls by itself once started, and seals the registry', async () => {
      register(() => Promise.resolve(TaskOutcome.completed()));
      const runner = makeRunner();
      runner.start();
      try {
        const id = await due();
        await vi.waitFor(async () => expect((await stored(id)).status).toBe(ScheduledTaskStatus.COMPLETED), EVENTUALLY);
        expect(() => registry.register({ type: 'test.late', handle: () => Promise.resolve(TaskOutcome.completed()) })).toThrow(TaskRegistrySealedError);
      } finally {
        await runner.stop();
      }
    });

    it('lets a run in flight finish when it stops within the grace period', async () => {
      const running = latch();
      const release = latch();
      register(async () => {
        running.open();
        await release.promise;
        return TaskOutcome.completed();
      });
      const id = await due();
      const runner = makeRunner();
      runner.start();
      await running.promise;

      const stopped = runner.stop();
      release.open();
      await stopped;

      expect((await stored(id)).status).toBe(ScheduledTaskStatus.COMPLETED);
    });

    it('stops claiming at once, and gives back the lease of a run that outlives the grace period', async () => {
      const running = latch();
      register(async () => {
        running.open();
        await new Promise(() => undefined); // never finishes
        return TaskOutcome.completed();
      });
      const id = await due();
      const other = await due({ runAt: later(1) });
      const runner = makeRunner('worker-1', { concurrency: 1, shutdownGraceMs: 50 });
      runner.start();
      await running.promise;

      clock.advance({ seconds: 1 });
      await runner.stop();

      expect(await stored(id)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0, claimedBy: null, leaseUntil: null, runAt: clock.now() });
      expect((await stored(other)).status).toBe(ScheduledTaskStatus.PENDING);
      expect(logs).toContainEqual(expect.stringMatching(new RegExp(`^scheduled_task_released taskId=${id} type=test\\.ping`)));
    });
  });
});
