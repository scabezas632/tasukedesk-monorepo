import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK, RECOMPUTE_LEVEL_SLA_DUE_TASK } from '../../../application/level-sla-tasks.js';
import type { RecalculateEscalationLevelSla, RecomputeLevelSlaDueInstants, RetargetEscalationLevelSlaForCompany } from '../../../application/recompute-level-sla.js';
import {
  FOLLOW_UP_WAIT_MS,
  LevelSlaCalendarHandler,
  LevelSlaCompanyHandler,
  LevelSlaPriorityHandler,
  RecomputeLevelSlaDueFollowUpTaskHandler,
  RecomputeLevelSlaDueTaskHandler,
} from '../level-sla-recompute.handlers.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: 'e-1',
  type,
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

describe('LevelSlaCalendarHandler (ADR-0059 §3 for the level clocks)', () => {
  it('schedules the recompute of the level clocks of the product at the instant of the event, apart from the one of ticketing', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new LevelSlaCalendarHandler(scheduler);
    expect(handler.consumer).toBe('escalations-sla-calendar');
    expect(handler.eventTypes).toEqual(['products.sla-configured']);
    await handler.handle(envelope('products.sla-configured', { productId: PRODUCT }));
    expect(scheduler.tasks.map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_LEVEL_SLA_DUE_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:00:00.000Z'), `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${PRODUCT}`],
    ]);
  });

  it('schedules a follow-up when the product task is already there, which may be running past its last read of the calendar (R3 review)', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new LevelSlaCalendarHandler(scheduler);
    await handler.handle(envelope('products.sla-configured', { productId: PRODUCT }));
    await handler.handle({ ...envelope('products.sla-configured', { productId: PRODUCT }), id: 'e-2', occurredAt: new Date('2026-10-15T12:05:00.000Z') });
    await handler.handle({ ...envelope('products.sla-configured', { productId: PRODUCT }), id: 'e-3', occurredAt: new Date('2026-10-15T12:06:00.000Z') });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_LEVEL_SLA_DUE_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:00:00.000Z'), `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${PRODUCT}`],
      [RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK, { productId: PRODUCT }, new Date('2026-10-15T12:05:00.000Z'), `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${PRODUCT}:follow-up`],
    ]);
  });

  it('fails for good on a payload outside its contract', async () => {
    await expect(new LevelSlaCalendarHandler(new InMemoryScheduler(new FakeIdGenerator())).handle(envelope('products.sla-configured', { productId: 'nope' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('LevelSlaPriorityHandler (ADR-0059 §2: a priority change recalculates the open escalations of the ticket)', () => {
  it('recalculates the level clocks of the ticket with its new priority, in the tenant of the event', async () => {
    const calls: unknown[] = [];
    const handler = new LevelSlaPriorityHandler({ execute: (command: unknown) => (calls.push(command), Promise.resolve({ recalculated: 1 })) } as unknown as RecalculateEscalationLevelSla);
    expect(handler.consumer).toBe('escalations-level-sla-priority');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-priority-changed']);
    await handler.handle(envelope('ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }));
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, ticketId: TICKET }]); // the priority is read again: the event's may not govern (ADR-0066 §3)
  });

  it('fails for good on a payload outside its contract', async () => {
    const handler = new LevelSlaPriorityHandler({ execute: () => Promise.resolve({ recalculated: 0 }) } as unknown as RecalculateEscalationLevelSla);
    await expect(handler.handle(envelope('ticketing.ticket-priority-changed', { ticketId: TICKET, productId: PRODUCT, from: 'NORMAL', to: 'SOON' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('LevelSlaCompanyHandler (ADR-0060 §5: a company change of a ticket retargets its open escalations)', () => {
  it('retargets the level clocks of the ticket, in the tenant of the event, under an inbox key of its own', async () => {
    const calls: unknown[] = [];
    const handler = new LevelSlaCompanyHandler({ execute: (command: unknown) => (calls.push(command), Promise.resolve({ retargeted: 1 })) } as unknown as RetargetEscalationLevelSlaForCompany);
    expect(handler.consumer).toBe('escalations-level-sla-company');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-company-changed']);
    await handler.handle(envelope('ticketing.ticket-company-changed', { ticketId: TICKET, productId: PRODUCT, from: null, to: '00000000-0000-7000-8000-00000000c0a1' }));
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, ticketId: TICKET }]);
  });

  it('fails for good on a payload outside its contract', async () => {
    const handler = new LevelSlaCompanyHandler({ execute: () => Promise.resolve({ retargeted: 0 }) } as unknown as RetargetEscalationLevelSlaForCompany);
    await expect(handler.handle(envelope('ticketing.ticket-company-changed', { ticketId: TICKET, productId: PRODUCT, from: null, to: 'acme' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('RecomputeLevelSlaDueTaskHandler', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-1', type: RECOMPUTE_LEVEL_SLA_DUE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('runs the recompute for the product of the task and completes, or runs again at once when it did not finish', async () => {
    const calls: unknown[] = [];
    let complete = true;
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    const handler = new RecomputeLevelSlaDueTaskHandler({ execute: (command: unknown) => (calls.push(command), Promise.resolve({ rescheduled: 2, complete })) } as unknown as RecomputeLevelSlaDueInstants, clock);
    expect(handler.type).toBe(RECOMPUTE_LEVEL_SLA_DUE_TASK);
    expect(await handler.handle(run({ productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT }]);
    complete = false;
    expect(await handler.handle(run({ productId: PRODUCT }))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new RecomputeLevelSlaDueTaskHandler({ execute: () => Promise.resolve({ rescheduled: 0, complete: true }) } as unknown as RecomputeLevelSlaDueInstants, new FakeClock());
    for (const payload of [{}, { productId: 'nope' }, { productId: PRODUCT, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('RecomputeLevelSlaDueFollowUpTaskHandler (B4: never side by side with the product task)', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-2', type: RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('waits without recomputing while the product task is there', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    await scheduler.schedule({ type: RECOMPUTE_LEVEL_SLA_DUE_TASK, payload: { productId: PRODUCT }, runAt: clock.now(), dedupeKey: `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${PRODUCT}` });
    const handler = new RecomputeLevelSlaDueFollowUpTaskHandler(scheduler, clock);
    expect(handler.type).toBe(RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK);
    expect(await handler.handle(run({ productId: PRODUCT }))).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + FOLLOW_UP_WAIT_MS) });
    expect(scheduler.pending()).toHaveLength(1);
  });

  it('hands over to a fresh product task once the product task is gone, and completes', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-15T12:00:00.000Z'));
    expect(await new RecomputeLevelSlaDueFollowUpTaskHandler(scheduler, clock).handle(run({ productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [RECOMPUTE_LEVEL_SLA_DUE_TASK, { productId: PRODUCT }, clock.now(), `${RECOMPUTE_LEVEL_SLA_DUE_TASK}:${PRODUCT}`],
    ]);
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new RecomputeLevelSlaDueFollowUpTaskHandler(new InMemoryScheduler(new FakeIdGenerator()), new FakeClock());
    for (const payload of [{}, { productId: 'nope' }, { productId: PRODUCT, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
