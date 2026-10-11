import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduleTask } from '../../../application/scheduler.js';
import { Err, Ok } from '../../../kernel/result.js';
import { MongoTransactionRunner } from '../../persistence/mongo-transaction-runner.js';
import { TenantScopedCollection } from '../../persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../persistence/uuid-binary.js';
import { TenantContext, TenantContextError } from '../../tenancy/tenant-context.js';
import { MongoScheduler } from '../mongo-scheduler.js';
import { FINISHED_TASK_RETENTION_MS, ScheduledTaskSchema, ScheduledTaskStatus } from '../scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../scheduled-task.schema.js';

describe('MongoScheduler', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  let tx: MongoTransactionRunner;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const tenants = new TenantContext();
  const inA = <T>(work: () => Promise<T>): Promise<T> => tenants.run(TEST_TENANT_ID, work);
  const inB = <T>(work: () => Promise<T>): Promise<T> => tenants.run(OTHER_TENANT_ID, work);
  const task = (overrides: Partial<ScheduleTask> = {}): ScheduleTask => ({ type: 'test.ping', payload: { mailboxId: 'm-1' }, runAt: new Date(clock.now().getTime() + 60_000), ...overrides });
  const stored = (id: string) => model.findById(toBinary(id)).lean<ScheduledTaskDoc>();

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await model.init();
    tx = new MongoTransactionRunner(db.connection);
    scheduler = new MongoScheduler(new TenantScopedCollection(model, tenants), clock, new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    clock.advance({ minutes: 10 });
  });

  it('stores a pending task of the tenant in context, with no attempt made yet', async () => {
    const runAt = new Date(clock.now().getTime() + 5000);
    const ref = await inA(() => scheduler.schedule(task({ runAt })));

    expect(ref.created).toBe(true);
    const doc = await stored(ref.id);
    expect(doc).toMatchObject({ type: 'test.ping', payload: { mailboxId: 'm-1' }, runAt, status: ScheduledTaskStatus.PENDING, attempts: 0, claimedBy: null, leaseUntil: null, lastError: null, createdAt: clock.now() });
    expect(fromBinary(doc!.tenantId)).toBe(TEST_TENANT_ID);
    expect(doc).not.toHaveProperty('dedupeKey');
  });

  it('refuses to schedule outside a tenant: it fails closed, never with a default tenant', async () => {
    await expect(scheduler.schedule(task())).rejects.toThrow(TenantContextError);
    expect(await model.countDocuments()).toBe(0);
  });

  it.each<[string, Partial<ScheduleTask>]>([
    ['an empty type', { type: '' }],
    ['a type that is not a dotted kebab name', { type: 'Test Ping' }],
    ['an invalid date', { runAt: new Date(Number.NaN) }],
    ['an empty dedupe key', { dedupeKey: '' }],
    ['a payload that is not a plain object', { payload: ['a'] as unknown as ScheduleTask['payload'] }],
  ])('refuses a task with %s (a bug in the caller)', async (_, overrides) => {
    await expect(inA(() => scheduler.schedule(task(overrides)))).rejects.toThrow(RangeError);
  });

  describe('dedupe key', () => {
    it('keeps a single pending task per key in a tenant: scheduling again answers the one already there', async () => {
      const first = await inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })));
      const again = await inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1', runAt: new Date(clock.now().getTime() + 1) })));

      expect(again).toEqual({ id: first.id, created: false });
      expect(await model.countDocuments()).toBe(1);
      expect((await stored(first.id))?.runAt).toEqual(new Date(clock.now().getTime() + 60_000)); // the first one is unchanged
    });

    it('scopes the key to the tenant: another tenant gets its own task', async () => {
      const a = await inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })));
      const b = await inB(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })));

      expect(b.created).toBe(true);
      expect(b.id).not.toBe(a.id);
    });

    it('creates exactly one task when two callers race for the same key', async () => {
      const refs = await Promise.all(Array.from({ length: 8 }, () => inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })))));

      expect(new Set(refs.map((ref) => ref.id)).size).toBe(1);
      expect(refs.filter((ref) => ref.created)).toHaveLength(1);
      expect(await model.countDocuments()).toBe(1);
    });

    it('frees the key once its task is no longer pending', async () => {
      const first = await inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })));
      expect(await inA(() => scheduler.cancelByKey('poll:m-1'))).toBe(true);

      const next = await inA(() => scheduler.schedule(task({ dedupeKey: 'poll:m-1' })));
      expect(next.created).toBe(true);
      expect(next.id).not.toBe(first.id);
      expect(await stored(first.id)).not.toHaveProperty('dedupeKey');
    });
  });

  describe('transactions (the caller\'s unit of work)', () => {
    it('commits the task with the work that scheduled it', async () => {
      const result = await inA(() => tx.run(async () => Ok(await scheduler.schedule(task({ dedupeKey: 'deliver:r-1' })))));

      expect(result.isOk()).toBe(true);
      expect(await model.countDocuments()).toBe(1);
    });

    it('rolls the task back with the work that scheduled it', async () => {
      await inA(() =>
        tx.run(async () => {
          await scheduler.schedule(task());
          await scheduler.schedule(task({ dedupeKey: 'deliver:r-1' }));
          return Err('rejected');
        }),
      );

      expect(await model.countDocuments()).toBe(0);
    });

    it('rolls a cancellation back with the work that made it', async () => {
      const ref = await inA(() => scheduler.schedule(task()));
      await inA(() =>
        tx.run(async () => {
          await scheduler.cancel(ref.id);
          return Err('rejected');
        }),
      );

      expect((await stored(ref.id))?.status).toBe(ScheduledTaskStatus.PENDING);
    });
  });

  describe('cancel', () => {
    it('cancels a pending task, frees its key and keeps it until the retention ends', async () => {
      const ref = await inA(() => scheduler.schedule(task({ dedupeKey: 'deliver:r-1' })));

      expect(await inA(() => scheduler.cancel(ref.id))).toBe(true);

      const doc = await stored(ref.id);
      expect(doc).toMatchObject({ status: ScheduledTaskStatus.CANCELLED, finishedAt: clock.now(), purgeAt: new Date(clock.now().getTime() + FINISHED_TASK_RETENTION_MS) });
      expect(doc).not.toHaveProperty('dedupeKey');
      expect(await inA(() => scheduler.cancel(ref.id))).toBe(false); // only once
    });

    it('does not cancel a task that is already running', async () => {
      const ref = await inA(() => scheduler.schedule(task({ dedupeKey: 'deliver:r-1' })));
      await model.updateOne({ _id: toBinary(ref.id) }, { $set: { status: ScheduledTaskStatus.RUNNING } });

      expect(await inA(() => scheduler.cancel(ref.id))).toBe(false);
      expect(await inA(() => scheduler.cancelByKey('deliver:r-1'))).toBe(false);
      expect((await stored(ref.id))?.status).toBe(ScheduledTaskStatus.RUNNING);
    });

    it('never cancels the task of another tenant, by id or by key', async () => {
      const ref = await inA(() => scheduler.schedule(task({ dedupeKey: 'deliver:r-1' })));

      expect(await inB(() => scheduler.cancel(ref.id))).toBe(false);
      expect(await inB(() => scheduler.cancelByKey('deliver:r-1'))).toBe(false);
      expect((await stored(ref.id))?.status).toBe(ScheduledTaskStatus.PENDING);
    });

    it('answers false for an id that is not one, without asking the store', async () => {
      expect(await inA(() => scheduler.cancel('not-an-id'))).toBe(false);
    });
  });
});
