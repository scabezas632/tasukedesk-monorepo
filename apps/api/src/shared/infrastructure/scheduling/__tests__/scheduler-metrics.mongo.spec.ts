import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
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
    const gauges = () => {
      registerSchedulerGauges(metrics, new MongoSchedulerGauges(singleTaskStore(model), clock), clock);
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
  });
});
