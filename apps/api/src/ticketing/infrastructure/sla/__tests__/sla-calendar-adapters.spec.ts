import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { ScheduledTaskRef, Scheduler, ScheduleTask } from '../../../../shared/application/scheduler.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { RecomputeSlaDueInstants } from '../../../application/recompute-sla-due-instants.js';
import { RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK, RECOMPUTE_SLA_DUE_TASK } from '../../../application/sla-recompute-task.js';
import { FOLLOW_UP_WAIT_MS, RecomputeSlaDueFollowUpTaskHandler, RecomputeSlaDueTaskHandler } from '../recompute-sla-due.task-handler.js';
import { SlaConfiguredHandler } from '../sla-configured.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const configured = (payload: Record<string, unknown> = { productId: PRODUCT }): EventEnvelope => ({
  id: 'e-1',
  type: 'products.sla-configured',
  schemaVersion: 1,
  occurredAt: new Date('2026-10-15T12:00:00.000Z'),
  aggregateType: 'Product',
  aggregateId: PRODUCT,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e1' },
  correlationId: 'c-1',
  causationId: 'c-1',
  payload,
});

describe('SlaConfiguredHandler (ADR-0059 §3: a configured SLA schedules the recompute of the due instants of its product)', () => {
  it('schedules the recompute of the product at the instant of the event', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new SlaConfiguredHandler(scheduler);
    expect(handler.eventTypes).toEqual(['products.sla-configured']);
    await handler.handle(configured());
    expect(scheduler.tasks.map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_SLA_DUE_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:00:00.000Z'), `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}`],
    ]);
  });

  it('schedules a follow-up when the product task is already there, which may be running past its last read of the calendar; never a third', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new SlaConfiguredHandler(scheduler);
    await handler.handle(configured());
    await handler.handle({ ...configured(), id: 'e-2', occurredAt: new Date('2026-10-15T12:05:00.000Z') });
    await handler.handle({ ...configured(), id: 'e-3', occurredAt: new Date('2026-10-15T12:06:00.000Z') });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_SLA_DUE_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:00:00.000Z'), `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}`],
      [RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:05:00.000Z'), `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}:follow-up`],
    ]);
  });

  it('schedules only the product task again once the earlier one finished', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new SlaConfiguredHandler(scheduler);
    await handler.handle(configured());
    scheduler.complete(`${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}`);
    await handler.handle({ ...configured(), id: 'e-2', occurredAt: new Date('2026-10-15T12:05:00.000Z') });
    expect(scheduler.pending().map((task) => task.dedupeKey)).toEqual([`${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}`]);
  });

  it('fails for good on a payload outside its contract, never echoing it', async () => {
    const handler = new SlaConfiguredHandler(new InMemoryScheduler(new FakeIdGenerator()));
    await expect(handler.handle(configured({ productId: 'nope' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('RecomputeSlaDueTaskHandler', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-1', type: RECOMPUTE_SLA_DUE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('runs the recompute for the product of the task, in its tenant, and completes', async () => {
    const calls: unknown[] = [];
    const handler = new RecomputeSlaDueTaskHandler({ execute: (command: unknown) => (calls.push(command), Promise.resolve({ rescheduled: 2, complete: true })) } as unknown as RecomputeSlaDueInstants, new FakeClock());
    expect(await handler.handle(run({ productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT }]);
  });

  it('runs again at once, keeping its per-product key, when the recompute did not finish (the calendar kept changing)', async () => {
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    const handler = new RecomputeSlaDueTaskHandler({ execute: () => Promise.resolve({ rescheduled: 0, complete: false }) } as unknown as RecomputeSlaDueInstants, clock);
    expect(await handler.handle(run({ productId: PRODUCT }))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new RecomputeSlaDueTaskHandler({ execute: () => Promise.resolve({ rescheduled: 0, complete: true }) } as unknown as RecomputeSlaDueInstants, new FakeClock());
    for (const payload of [{}, { productId: 'nope' }, { productId: PRODUCT, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

/** Like `scheduled_tasks`: a key is held while its task is PENDING or RUNNING, and free once the task finished. */
class KeyHoldingScheduler implements Scheduler {
  private readonly ids = new FakeIdGenerator();
  readonly tasks: Array<ScheduleTask & { readonly id: string; status: 'PENDING' | 'RUNNING' | 'COMPLETED' }> = [];

  schedule(task: ScheduleTask): Promise<ScheduledTaskRef> {
    const holder = this.tasks.find((t) => t.dedupeKey === task.dedupeKey && t.status !== 'COMPLETED');
    if (task.dedupeKey !== undefined && holder !== undefined) return Promise.resolve({ id: holder.id, created: false });
    const id = this.ids.next();
    this.tasks.push({ ...task, id, status: 'PENDING' });
    return Promise.resolve({ id, created: true });
  }

  cancel = () => Promise.resolve(false);
  cancelByKey = () => Promise.resolve(false);

  /** The active task of `type`; it must exist. */
  active(type: string) {
    const task = this.tasks.find((t) => t.type === type && t.status !== 'COMPLETED');
    if (task === undefined) throw new Error(`no active ${type}`);
    return task;
  }
}

describe('RecomputeSlaDueFollowUpTaskHandler (never side by side with the product task)', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-2', type: RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('waits, without recomputing nor spending an attempt, while the product task is there', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    await scheduler.schedule({ type: RECOMPUTE_SLA_DUE_TASK, payload: { productId: PRODUCT }, runAt: clock.now(), dedupeKey: `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}` });
    const handler = new RecomputeSlaDueFollowUpTaskHandler(scheduler, clock);
    expect(handler.type).toBe(RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK);
    expect(await handler.handle(run({ productId: PRODUCT }))).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + FOLLOW_UP_WAIT_MS) });
    expect(scheduler.pending()).toHaveLength(1);
  });

  it('hands over to a fresh product task once the product task is gone, and completes', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    expect(await new RecomputeSlaDueFollowUpTaskHandler(scheduler, clock).handle(run({ productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_SLA_DUE_TASK, { productId: PRODUCT }, clock.now(), `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}`],
    ]);
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new RecomputeSlaDueFollowUpTaskHandler(new InMemoryScheduler(new FakeIdGenerator()), new FakeClock());
    for (const payload of [{}, { productId: 'nope' }, { productId: PRODUCT, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('never loses a change: three changes while the product task runs past its last read end with a fresh product task scheduled after the last one', async () => {
    const scheduler = new KeyHoldingScheduler();
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    const configuredHandler = new SlaConfiguredHandler(scheduler);
    const followUp = new RecomputeSlaDueFollowUpTaskHandler(scheduler, clock);

    await configuredHandler.handle(configured());
    const product = scheduler.active(RECOMPUTE_SLA_DUE_TASK);
    product.status = 'RUNNING'; // and already past its last read of the calendar
    await configuredHandler.handle({ ...configured(), id: 'e-2', occurredAt: new Date('2026-10-15T12:05:00.000Z') });
    await configuredHandler.handle({ ...configured(), id: 'e-3', occurredAt: new Date('2026-10-15T12:06:00.000Z') }); // deduplicated against both
    const waiting = scheduler.active(RECOMPUTE_SLA_DUE_FOLLOW_UP_TASK);

    // While the product task runs, the follow-up only waits: it never runs side by side with it.
    waiting.status = 'RUNNING';
    expect((await followUp.handle(run(waiting.payload))).kind).toBe('DEFERRED');
    waiting.status = 'PENDING';
    expect(scheduler.tasks.filter((t) => t.type === RECOMPUTE_SLA_DUE_TASK)).toHaveLength(1);

    product.status = 'COMPLETED';
    clock.advance({ minutes: 1 });
    waiting.status = 'RUNNING';
    expect(await followUp.handle(run(waiting.payload))).toEqual({ kind: 'COMPLETED' });
    waiting.status = 'COMPLETED';

    // A fresh product task, created after the third change, reads the newest calendar.
    const fresh = scheduler.active(RECOMPUTE_SLA_DUE_TASK);
    expect(fresh.id).not.toBe(product.id);
    expect(fresh.runAt).toEqual(clock.now());
  });
});
