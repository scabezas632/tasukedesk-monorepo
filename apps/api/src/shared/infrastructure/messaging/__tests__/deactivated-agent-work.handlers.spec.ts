import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../application/event-envelope.js';
import { PermanentHandlerError } from '../../../application/permanent-handler-error.js';
import type { ScheduledTaskRef, Scheduler, ScheduleTask } from '../../../application/scheduler.js';
import type { DeactivatedAgentWorkCommand, DeactivatedAgentWorkTypes } from '../../../application/deactivated-agent-work.js';
import { AgentDeactivatedWorkScheduler, AgentDowngradedWorkScheduler, DeactivatedAgentFollowUpTaskHandler, DeactivatedAgentTaskHandler, FOLLOW_UP_WAIT_MS } from '../deactivated-agent-work.handlers.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';
const EVENT = '00000000-0000-7000-8000-0000000000e1';
const TYPES: DeactivatedAgentWorkTypes = { task: 'ticketing.unassign-deactivated-agent', followUp: 'ticketing.unassign-deactivated-agent-follow-up' };
const KEY = `${TYPES.task}:${AGENT}`;
const work = { agentId: AGENT, eventId: EVENT, correlationId: 'c-1' };

const deactivated = (overrides: Partial<EventEnvelope> = {}, payload: Record<string, unknown> = { agentId: AGENT }): EventEnvelope => ({
  id: EVENT,
  type: 'identity.agent-deactivated',
  schemaVersion: 1,
  occurredAt: new Date('2026-10-17T12:00:00.000Z'),
  aggregateType: 'Agent',
  aggregateId: AGENT,
  aggregateVersion: 4,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000ad' },
  correlationId: 'c-1',
  causationId: 'c-0',
  payload,
  ...overrides,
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

  active(type: string) {
    const task = this.tasks.find((t) => t.type === type && t.status !== 'COMPLETED');
    if (task === undefined) throw new Error(`no active ${type}`);
    return task;
  }
}

describe('AgentDeactivatedWorkScheduler (ADR-0065 §3: a deactivation schedules the work over the agent\'s items, per agent)', () => {
  it('consumes identity.agent-deactivated under its own consumer name and schedules the task of the agent at the instant of the event, with the event as its cause', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDeactivatedWorkScheduler('ticketing-deactivated-agent-unassignment', TYPES, scheduler);
    expect(handler.consumer).toBe('ticketing-deactivated-agent-unassignment');
    expect(handler.eventTypes).toEqual(['identity.agent-deactivated']);
    await handler.handle(deactivated({}, { agentId: AGENT.toUpperCase() }));
    expect(scheduler.tasks.map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([[TYPES.task, work, new Date('2026-10-17T12:00:00.000Z'), KEY]]);
  });

  it('schedules one follow-up when the task of the agent is already there, which may be running past the items it already read; never a third', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDeactivatedWorkScheduler('c', TYPES, scheduler);
    const SECOND = '00000000-0000-7000-8000-0000000000e2';
    await handler.handle(deactivated());
    await handler.handle(deactivated({ id: SECOND, correlationId: 'c-2', occurredAt: new Date('2026-10-17T12:05:00.000Z') }));
    await handler.handle(deactivated({ id: '00000000-0000-7000-8000-0000000000e3', occurredAt: new Date('2026-10-17T12:06:00.000Z') }));
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.dedupeKey])).toEqual([
      [TYPES.task, work, KEY],
      [TYPES.followUp, { agentId: AGENT, eventId: SECOND, correlationId: 'c-2' }, `${KEY}:follow-up`],
    ]);
  });

  it('keeps the agents apart: the task of one agent never holds back another\'s', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDeactivatedWorkScheduler('c', TYPES, scheduler);
    const OTHER = '00000000-0000-7000-8000-0000000000a2';
    await handler.handle(deactivated());
    await handler.handle(deactivated({ id: '00000000-0000-7000-8000-0000000000e2' }, { agentId: OTHER }));
    expect(scheduler.pending().map((task) => task.dedupeKey)).toEqual([KEY, `${TYPES.task}:${OTHER}`]);
  });

  it('fails for good on a payload outside its contract, never echoing it', async () => {
    const handler = new AgentDeactivatedWorkScheduler('c', TYPES, new InMemoryScheduler(new FakeIdGenerator()));
    for (const payload of [{}, { agentId: 'nope' }, { agentId: AGENT, email: 'x@y.z' }]) {
      const failure = await handler.handle(deactivated({}, payload)).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PermanentHandlerError);
      expect(String((failure as Error).message)).not.toContain('nope');
    }
  });
});

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const SCOPED_KEY = `${KEY}:${PRODUCT}`;
const scopedWork = { ...work, productId: PRODUCT };

const roleChanged = (overrides: Partial<EventEnvelope> = {}, payload: Record<string, unknown> = { agentId: AGENT, productId: PRODUCT, from: 'AGENT', to: 'VIEWER' }): EventEnvelope =>
  deactivated({ type: 'identity.product-role-changed', productId: PRODUCT, ...overrides }, payload);

describe('AgentDowngradedWorkScheduler (ADR-0121 §4: a downgrade to VIEWER schedules the same work, scoped to the product)', () => {
  it('consumes identity.product-role-changed under its own consumer name and schedules the task of the agent in that product, apart from a deactivation\'s', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDowngradedWorkScheduler('ticketing-downgraded-agent-unassignment', TYPES, scheduler);
    expect(handler.consumer).toBe('ticketing-downgraded-agent-unassignment');
    expect(handler.eventTypes).toEqual(['identity.product-role-changed']);
    await new AgentDeactivatedWorkScheduler('c', TYPES, scheduler).handle(deactivated({ id: '00000000-0000-7000-8000-0000000000e9' }));
    await handler.handle(roleChanged({}, { agentId: AGENT.toUpperCase(), productId: PRODUCT.toUpperCase(), from: 'SUPERVISOR', to: 'VIEWER' }));
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.dedupeKey])).toEqual([
      [TYPES.task, { ...work, eventId: '00000000-0000-7000-8000-0000000000e9' }, KEY],
      [TYPES.task, scopedWork, SCOPED_KEY],
    ]);
  });

  it('schedules nothing for a change that keeps at least AGENT', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDowngradedWorkScheduler('c', TYPES, scheduler);
    for (const [from, to] of [['VIEWER', 'AGENT'], ['SUPERVISOR', 'AGENT'], ['AGENT', 'PRODUCT_ADMIN']]) await handler.handle(roleChanged({}, { agentId: AGENT, productId: PRODUCT, from, to }));
    expect(scheduler.pending()).toEqual([]);
  });

  it('schedules one follow-up, scoped to the product too, when the task of the agent in that product is already there', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AgentDowngradedWorkScheduler('c', TYPES, scheduler);
    await handler.handle(roleChanged());
    await handler.handle(roleChanged({ id: '00000000-0000-7000-8000-0000000000e2', correlationId: 'c-2' }));
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.dedupeKey])).toEqual([
      [TYPES.task, scopedWork, SCOPED_KEY],
      [TYPES.followUp, { ...scopedWork, eventId: '00000000-0000-7000-8000-0000000000e2', correlationId: 'c-2' }, `${SCOPED_KEY}:follow-up`],
    ]);
  });

  it('fails for good on a payload outside its contract, never echoing it', async () => {
    const handler = new AgentDowngradedWorkScheduler('c', TYPES, new InMemoryScheduler(new FakeIdGenerator()));
    for (const payload of [{}, { agentId: AGENT, productId: 'nope', from: 'AGENT', to: 'VIEWER' }, { agentId: AGENT, productId: PRODUCT, from: 'AGENT', to: 'VIEWER', email: 'x@y.z' }]) {
      const failure = await handler.handle(roleChanged({}, payload)).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PermanentHandlerError);
      expect(String((failure as Error).message)).not.toContain('nope');
    }
  });
});

describe('DeactivatedAgentTaskHandler', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-1', type: TYPES.task, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('runs the work for the agent of the task, in its tenant, caused by the deactivation, and completes', async () => {
    const calls: DeactivatedAgentWorkCommand[] = [];
    const handler = new DeactivatedAgentTaskHandler(TYPES, { execute: (command) => (calls.push(command), Promise.resolve({ complete: true })) }, new FakeClock());
    expect(handler.type).toBe(TYPES.task);
    expect(await handler.handle(run({ ...work, agentId: AGENT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, agentId: AGENT, causationId: EVENT, correlationId: 'c-1' }]);
  });

  it('runs the work scoped to the product of a downgrade when the task names one', async () => {
    const calls: DeactivatedAgentWorkCommand[] = [];
    const handler = new DeactivatedAgentTaskHandler(TYPES, { execute: (command) => (calls.push(command), Promise.resolve({ complete: true })) }, new FakeClock());
    expect(await handler.handle(run({ ...scopedWork, productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, agentId: AGENT, causationId: EVENT, correlationId: 'c-1', productId: PRODUCT }]);
    for (const payload of [{ ...work, productId: 'nope' }, { ...scopedWork, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('runs again at once, keeping its per-agent key, when the work did not finish', async () => {
    const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
    const handler = new DeactivatedAgentTaskHandler(TYPES, { execute: () => Promise.resolve({ complete: false }) }, clock);
    expect(await handler.handle(run(work))).toEqual({ kind: 'RESCHEDULED', runAt: clock.now() });
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new DeactivatedAgentTaskHandler(TYPES, { execute: () => Promise.resolve({ complete: true }) }, new FakeClock());
    for (const payload of [{}, { ...work, agentId: 'nope' }, { ...work, extra: 1 }, { agentId: AGENT, eventId: EVENT }, { ...work, correlationId: '' }, { ...work, eventId: 7 }]) {
      await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    }
  });
});

describe('DeactivatedAgentFollowUpTaskHandler (never side by side with the task of the agent)', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 't-2', type: TYPES.followUp, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

  it('waits, without running the work nor spending an attempt, while the task of the agent is there', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
    await scheduler.schedule({ type: TYPES.task, payload: work, runAt: clock.now(), dedupeKey: KEY });
    const handler = new DeactivatedAgentFollowUpTaskHandler(TYPES, scheduler, clock);
    expect(handler.type).toBe(TYPES.followUp);
    expect(await handler.handle(run(work))).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + FOLLOW_UP_WAIT_MS) });
    expect(scheduler.pending()).toHaveLength(1);
  });

  it('hands over to a fresh task of the agent, with its own cause, once the task is gone, and completes', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
    expect(await new DeactivatedAgentFollowUpTaskHandler(TYPES, scheduler, clock).handle(run(work))).toEqual({ kind: 'COMPLETED' });
    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([[TYPES.task, work, clock.now(), KEY]]);
  });

  it('hands over to a fresh task scoped to the same product when the follow-up names one', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
    await scheduler.schedule({ type: TYPES.task, payload: work, runAt: clock.now(), dedupeKey: KEY }); // the whole-agent task never holds back a scoped one
    expect(await new DeactivatedAgentFollowUpTaskHandler(TYPES, scheduler, clock).handle(run(scopedWork))).toEqual({ kind: 'COMPLETED' });
    expect(scheduler.pending().map((task) => [task.payload, task.dedupeKey])).toEqual([[work, KEY], [scopedWork, SCOPED_KEY]]);
  });

  it('fails for good on a payload it never schedules', async () => {
    const handler = new DeactivatedAgentFollowUpTaskHandler(TYPES, new InMemoryScheduler(new FakeIdGenerator()), new FakeClock());
    for (const payload of [{}, { ...work, agentId: 'nope' }, { ...work, extra: 1 }]) await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('never loses a deactivation: one handled while the task runs ends with a fresh task scheduled after the running one is gone', async () => {
    const scheduler = new KeyHoldingScheduler();
    const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
    const handler = new AgentDeactivatedWorkScheduler('c', TYPES, scheduler);
    const followUp = new DeactivatedAgentFollowUpTaskHandler(TYPES, scheduler, clock);

    await handler.handle(deactivated());
    scheduler.active(TYPES.task).status = 'RUNNING'; // past the items it already read
    await handler.handle(deactivated({ id: '00000000-0000-7000-8000-0000000000e2' }));
    const waiting = scheduler.active(TYPES.followUp);
    expect(await followUp.handle(run(waiting.payload))).toMatchObject({ kind: 'DEFERRED' }); // never side by side
    scheduler.active(TYPES.task).status = 'COMPLETED';
    expect(await followUp.handle(run(waiting.payload))).toEqual({ kind: 'COMPLETED' });
    waiting.status = 'COMPLETED';
    expect(scheduler.tasks.filter((task) => task.status === 'PENDING').map((task) => task.type)).toEqual([TYPES.task]);
  });
});
