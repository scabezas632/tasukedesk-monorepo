import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { GAUGE_LOCATION_MAX_MS } from '../../../application/metrics.js';
import { PermanentHandlerError } from '../../../application/permanent-handler-error.js';
import { TaskOutcome } from '../../../application/scheduled-task-handler.js';
import type { ScheduledTaskHandler } from '../../../application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../../application/scheduler.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../scheduled-task-runner.js';
import type { TaskLocations } from '../scheduled-task-runner.js';
import { MongoSchedulerGauges } from '../scheduler-gauges.js';
import {
  registerSchedulerGauges,
  SCHEDULER_DUE_TASKS,
  SCHEDULER_FAILED_TASKS,
  SCHEDULER_LEASE_LOST,
  SCHEDULER_OLDEST_DUE_AGE,
  SCHEDULER_RUN_DURATION,
  SCHEDULER_RUNS,
} from '../scheduler.metrics.js';


/**
 * The healthy location reads a real database, which takes real time: the fake clock may only jump once its read settled, or its own time limit would fire too.
 * The cached read holds one timer, and each location's read one until it settles: two are left when only the stuck location still runs (one before the
 * locations are read, four while they all run). `vi.waitFor` polls on the real timers.
 */
const onlyTheStuckLocationLeft = () =>
  vi.waitFor(() => {
    expect(vi.getTimerCount()).toBe(2);
  });

describe('scheduler metrics (SP-14)', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  let registry: ScheduledTaskHandlerRegistry;
  let metrics: FakeMetrics;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();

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
    metrics = new FakeMetrics();
    for (const level of ['error', 'warn', 'log', 'debug'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const runner = () =>
    new ScheduledTaskRunner(singleTaskStore(model), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 5000 }, { workerId: 'w-1' }, metrics);
  const schedule = (overrides: Partial<ScheduleTask> = {}) => tenants.run(TEST_TENANT_ID, async () => (await scheduler.schedule({ type: 'test.ping', payload: {}, runAt: clock.now(), ...overrides })).id);
  const register = (handle: ScheduledTaskHandler['handle'], overrides: Partial<ScheduledTaskHandler> = {}) => registry.register({ type: 'test.ping', handle, ...overrides });
  const runs = (outcome: string, type = 'test.ping') => metrics.count(SCHEDULER_RUNS, { type, outcome });

  describe('runs by outcome', () => {
    it.each([
      ['COMPLETED', TaskOutcome.completed()],
      ['RESCHEDULED', TaskOutcome.rescheduled(new Date(TTL_SAFE_EPOCH.getTime() + 3_600_000 * 24 * 365))],
      ['DEFERRED', TaskOutcome.deferred(new Date(TTL_SAFE_EPOCH.getTime() + 3_600_000 * 24 * 365))],
      ['RETRY', TaskOutcome.retry()],
    ])('counts a run that answered %s, by its type', async (outcome, answer) => {
      register(() => Promise.resolve(answer));
      await schedule();
      await runner().runDue();
      expect(runs(outcome)).toBe(1);
      expect(metrics.seriesKeys().filter((key) => key.startsWith(SCHEDULER_RUNS.name))).toHaveLength(1);
    });

    it('counts a task that failed for good as FAILED (a permanent error, or the last attempt)', async () => {
      register(() => Promise.reject(new PermanentHandlerError('no')));
      await schedule();
      await runner().runDue();
      expect(runs('FAILED')).toBe(1);
    });

    it('counts a task of a type nobody handles under other, never its stored type', async () => {
      await schedule({ type: 'gone.task' });
      await model.updateMany({}, { $set: { type: 'jane@example.test' } });
      await runner().runDue();
      expect(runs('FAILED', 'other')).toBe(1);
      expect(metrics.seriesKeys().join()).not.toContain('example.test');
    });

    it('times the handler of each run', async () => {
      register(() => {
        clock.advance({ milliseconds: 1500 });
        return Promise.resolve(TaskOutcome.completed());
      });
      await schedule();
      await runner().runDue();
      expect(metrics.observed(SCHEDULER_RUN_DURATION, { type: 'test.ping' })).toEqual([1.5]);
    });

    it('counts a run whose outcome could not be recorded because its lease was lost', async () => {
      register(async () => {
        await model.updateMany({}, { $set: { claimedBy: 'another-worker' } });
        return TaskOutcome.completed();
      });
      await schedule();
      await runner().runDue();
      expect(metrics.count(SCHEDULER_LEASE_LOST, { type: 'test.ping' })).toBe(1);
    });
  });

  describe('gauges read from scheduled_tasks', () => {
    const gauges = (locations: TaskLocations = singleTaskStore(model), logger = new FakeAppLogger()) => {
      registerSchedulerGauges(metrics, new MongoSchedulerGauges(locations, clock, logger), clock);
      return metrics;
    };

    it('reports the due backlog and the age of its oldest task per type, and the failed tasks kept', async () => {
      const read = gauges();
      await schedule({ type: 'ticketing.deliver-reply', runAt: new Date(clock.now().getTime() - 90_000) });
      await schedule({ type: 'ticketing.deliver-reply', runAt: new Date(clock.now().getTime() - 30_000) });
      await schedule({ type: 'email.poll-mailbox', runAt: clock.now() });
      await schedule({ type: 'email.poll-mailbox', runAt: new Date(clock.now().getTime() + 60_000) }); // not due yet
      const failed = await schedule({ type: 'ticketing.send-system-notice', runAt: new Date(clock.now().getTime() + 60_000) });
      await model.updateOne({ _id: toBinary(failed) }, { $set: { status: ScheduledTaskStatus.FAILED } });

      expect(await read.read(SCHEDULER_DUE_TASKS)).toEqual(
        expect.arrayContaining([
          { value: 2, labels: { type: 'ticketing.deliver-reply' } },
          { value: 1, labels: { type: 'email.poll-mailbox' } },
        ]),
      );
      expect(await read.read(SCHEDULER_DUE_TASKS)).toHaveLength(2);
      expect(await read.read(SCHEDULER_OLDEST_DUE_AGE)).toEqual(
        expect.arrayContaining([
          { value: 90, labels: { type: 'ticketing.deliver-reply' } },
          { value: 0, labels: { type: 'email.poll-mailbox' } },
        ]),
      );
      expect(await read.read(SCHEDULER_FAILED_TASKS)).toEqual([{ value: 1, labels: { type: 'ticketing.send-system-notice' } }]);
    });

    it('reads the collection at most once per window, and again after it', async () => {
      const read = gauges();
      expect(await read.read(SCHEDULER_DUE_TASKS)).toEqual([]);
      await schedule();
      expect(await read.read(SCHEDULER_DUE_TASKS)).toEqual([]);
      clock.advance({ seconds: 15 });
      expect(await read.read(SCHEDULER_DUE_TASKS)).toEqual([{ value: 1, labels: { type: 'test.ping' } }]);
    });
  
    // A stored type is untrusted (a bad write, an old version): it is never a label, at the gauges too; such rows are merged under other.
    it('reports a stored type that is not a task type under other, in the due and failed gauges', async () => {
      const read = gauges();
      const past = new Date(clock.now().getTime() - 60_000);
      await model.collection.insertMany([
        { type: 'jane@example.test', status: ScheduledTaskStatus.PENDING, runAt: past },
        { type: 42, status: ScheduledTaskStatus.PENDING, runAt: new Date(clock.now().getTime() - 30_000) },
        { type: 'Not A Type', status: ScheduledTaskStatus.FAILED, runAt: past },
      ]);

      expect(await read.read(SCHEDULER_DUE_TASKS)).toEqual([{ value: 2, labels: { type: 'other' } }]);
      expect(await read.read(SCHEDULER_OLDEST_DUE_AGE)).toEqual([{ value: 60, labels: { type: 'other' } }]);
      expect(await read.read(SCHEDULER_FAILED_TASKS)).toEqual([{ value: 1, labels: { type: 'other' } }]);
    });

    describe('when a tenant location cannot be read', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      /** The healthy store, one whose database refuses, and one whose connection never answers. */
      const locations = (keys: readonly string[]): TaskLocations => ({
        all: () => Promise.resolve(keys),
        tasksAt: (location) => {
          if (location === 'healthy') return Promise.resolve(model);
          if (location === 'refusing') return Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
          return new Promise<never>(() => undefined);
        },
        locationOf: () => Promise.resolve('healthy'),
      });

      it('reports what the healthy locations hold, and logs each location left out by the error class only', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        await schedule({ type: 'ticketing.deliver-reply', runAt: new Date(clock.now().getTime() - 20_000) });
        const logger = new FakeAppLogger();
        const read = gauges(locations(['stuck', 'healthy', 'refusing']), logger);

        const due = read.read(SCHEDULER_DUE_TASKS);
        await onlyTheStuckLocationLeft();
        await vi.advanceTimersByTimeAsync(GAUGE_LOCATION_MAX_MS);
        expect(await due).toEqual([{ value: 1, labels: { type: 'ticketing.deliver-reply' } }]);
        expect(logger.warnings).toEqual([
          { event: 'metrics_gauge_location_failed', fields: { gauge: 'scheduler', error: 'GaugeReadTimeoutError' } },
          { event: 'metrics_gauge_location_failed', fields: { gauge: 'scheduler', error: 'Error', errorCode: 'ECONNREFUSED' } },
        ]);
      });

      it('fails the read when no location could be read, so the gauges are dropped rather than read as zero', async () => {
        const read = gauges(locations(['refusing']));
        await expect(read.read(SCHEDULER_FAILED_TASKS)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
      });
    });
  });
});
