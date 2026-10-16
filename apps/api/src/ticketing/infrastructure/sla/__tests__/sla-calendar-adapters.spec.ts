import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { RecomputeSlaDueInstants } from '../../../application/recompute-sla-due-instants.js';
import { RECOMPUTE_SLA_DUE_TASK } from '../../../application/sla-recompute-task.js';
import { RecomputeSlaDueTaskHandler } from '../recompute-sla-due.task-handler.js';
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
      [RECOMPUTE_SLA_DUE_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:05:00.000Z'), `${RECOMPUTE_SLA_DUE_TASK}:${PRODUCT}:follow-up`],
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
