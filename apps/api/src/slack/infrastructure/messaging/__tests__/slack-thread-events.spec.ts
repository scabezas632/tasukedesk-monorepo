import { escalationsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemorySlackThreadOrder } from '../../../../../test/in-memory/in-memory-slack-thread-order.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TICKET_THREAD_EVENT_TYPES } from '../../../../shared/application/ticket-thread-events.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduleTask, Scheduler } from '../../../../shared/application/scheduler.js';
import type { SlackThreadUpdate, ThreadOutcome } from '../../../application/post-slack-thread-update.js';
import { POST_SLACK_THREAD_UPDATE_TASK, SlackThreadEventsHandler } from '../slack-thread-events.handler.js';
import { SLACK_THREAD_GAP_POLL_MS, SLACK_THREAD_GAP_WAIT_MS, SlackThreadUpdateTaskHandler } from '../slack-thread-update.task-handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const AT = new Date('2026-10-13T12:00:00.000Z');
const EVENT = '00000000-0000-7000-8000-0000000000f1';
/** An event recorded without a number (none is since D32) keeps the order of its UUIDv7 id, after every numbered one. */
const inThreadOrder = (index: number) => ({ key: `slack-thread:${TICKET}`, position: `~${EVENT}.${String(index).padStart(4, '0')}` });
const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: EVENT, type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'c', causationId: 'c', payload,
});

class RecordingScheduler implements Scheduler {
  readonly tasks: ScheduleTask[] = [];
  schedule(task: ScheduleTask) {
    this.tasks.push(task);
    return Promise.resolve({ id: 't', created: true });
  }
  cancel = () => Promise.resolve(false);
  cancelByKey = () => Promise.resolve(false);
}

/** docs/06: the ticketing events a thread follows become post tasks (ADR-0054 §8: through the scheduler). */
describe('the Slack thread events', () => {
  it.each([
    ['ticketing.ticket-opened', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: PRODUCT, statusId: PRODUCT, workflowVersion: 1, priority: 'NORMAL', source: 'EMAIL', contactId: AGENT, topicId: null, messageId: MESSAGE }, { kind: 'OPENED', ticketId: TICKET }],
    ['ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: PRODUCT, toStatusId: PRODUCT, from: 'NEW', to: 'OPEN', workflowVersion: 1 }, { kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' }],
    ['ticketing.internal-note-added', { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL' }, { kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: MESSAGE }],
    ['ticketing.reply-delivered', { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT }, { kind: 'REPLY_SENT', ticketId: TICKET, messageId: MESSAGE }],
    // ADR-0118 §12: the values never travel; the post task reads them when it edits the parents.
    ['ticketing.ticket-custom-fields-changed', { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: AGENT, key: 'project', from: null, to: { value: 'CANARY-VALUE' } }] }, { kind: 'FIELDS_CHANGED', ticketId: TICKET }],
  ])('schedules the post of %s, with ids only', async (type, payload, update) => {
    const scheduler = new RecordingScheduler();

    await new SlackThreadEventsHandler(scheduler, () => true, new InMemorySlackThreadOrder()).handle(envelope(type, payload));

    expect(scheduler.tasks).toEqual([{ type: POST_SLACK_THREAD_UPDATE_TASK, payload: update, runAt: AT, sequence: inThreadOrder(0) }]);
  });

  // SP-18 (docs/06): an escalation opens the thread of the ticket in the channel of the team it reaches, and every step of it is told in the ticket's thread.
  const TEAM = '00000000-0000-7000-8000-0000000000b2';
  const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b3';
  const ESCALATION = { escalationId: '00000000-0000-7000-8000-0000000000e9', productId: PRODUCT, ticketIds: [TICKET] };
  const escalationEnvelope = (type: string, payload: Record<string, unknown>) => ({ ...envelope(type, payload), aggregateType: 'Escalation', aggregateId: ESCALATION.escalationId });
  it.each([
    ['escalations.escalation-opened', { ...ESCALATION, ownerTeamId: OTHER_TEAM, teamId: TEAM, level: 2 }, [{ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'OPENED' }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'OPENED', teamId: TEAM }]],
    ['escalations.escalation-redirected', { ...ESCALATION, fromTeamId: OTHER_TEAM, teamId: TEAM, level: 3, redirectCount: 1 }, [{ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'REDIRECTED', leg: 1 }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'REDIRECTED', leg: 1, teamId: TEAM }]],
    ['escalations.escalation-taken', { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'TAKEN' }]],
    ['escalations.information-requested', { ...ESCALATION, ownerTeamId: OTHER_TEAM, teamId: TEAM, level: 2, requestId: MESSAGE }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_REQUESTED', requestId: MESSAGE }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_REQUESTED', requestId: MESSAGE, teamId: TEAM }]],
    ['escalations.information-provided', { ...ESCALATION, teamId: TEAM, level: 2, requestId: MESSAGE }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_PROVIDED', requestId: MESSAGE }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_PROVIDED', requestId: MESSAGE, teamId: TEAM }]],
    ['escalations.escalation-resolved', { ...ESCALATION, teamId: TEAM, level: 2 }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RESOLVED' }]],
    ['escalations.escalation-returned', { ...ESCALATION, teamId: TEAM, level: 2 }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RETURNED' }]],
    // ADR-0065 §2: a release by the system is told in the ticket's thread like any other step.
    ['escalations.escalation-released', { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RELEASED' }]],
    ['escalations.escalation-released', { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT, releasedBy: null }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RELEASED' }]],
    // ADR-0071 §9: released by a person: the warning in the product thread and in the thread of the team that must take it.
    [
      'escalations.escalation-released',
      { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT, releasedBy: AGENT },
      [
        { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RELEASED', releasedByAgent: true },
        { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RELEASED', releasedByAgent: true, teamId: TEAM },
      ],
    ],
    // ADR-0071 §5: an assignment in the product thread only.
    ['escalations.escalation-assigned', { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT, previousAgentId: null }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'ASSIGNED' }]],
    // ADR-0056 §3: a note of the escalation is mirrored into the ticket's thread of the product channel and into the one of the team channel.
    [
      'escalations.note-added',
      { escalationId: ESCALATION.escalationId, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, noteId: MESSAGE },
      [
        { kind: 'ESCALATION_NOTE', ticketId: TICKET, escalationId: ESCALATION.escalationId, noteId: MESSAGE, teamId: null },
        { kind: 'ESCALATION_NOTE', ticketId: TICKET, escalationId: ESCALATION.escalationId, noteId: MESSAGE, teamId: TEAM },
      ],
    ],
  ])('schedules the posts of %s, with ids only', async (type, payload, updates) => {
    const scheduler = new RecordingScheduler();
    await new SlackThreadEventsHandler(scheduler, () => true, new InMemorySlackThreadOrder()).handle(escalationEnvelope(type, payload));
    expect(scheduler.tasks).toEqual(updates.map((update, index) => ({ type: POST_SLACK_THREAD_UPDATE_TASK, payload: update, runAt: AT, sequence: inThreadOrder(index) })));
  });

  it('subscribes to a reply on its delivery, never on its scheduling (golden rule 4)', () => {
    const handler = new SlackThreadEventsHandler(new RecordingScheduler(), () => true, new InMemorySlackThreadOrder());
    expect(handler.eventTypes).toContain('ticketing.reply-delivered');
    expect(handler.eventTypes).not.toContain('ticketing.reply-scheduled');
  });

  it('schedules nothing while Slack is not connected (ADR-0037)', async () => {
    const scheduler = new RecordingScheduler();

    await new SlackThreadEventsHandler(scheduler, () => false, new InMemorySlackThreadOrder()).handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT }));

    expect(scheduler.tasks).toEqual([]);
  });

  // D32: the number of the event in the ticket orders the posts, and is acknowledged whether something was posted or not.
  it('orders the posts by the number of the event in each ticket, and acknowledges it', async () => {
    const scheduler = new RecordingScheduler();
    const order = new InMemorySlackThreadOrder();
    const event = { ...escalationEnvelope('escalations.escalation-opened', { ...ESCALATION, ownerTeamId: OTHER_TEAM, teamId: TEAM, level: 2 }), ticketSequence: { [TICKET]: 12 } };

    await new SlackThreadEventsHandler(scheduler, () => true, order).handle(event);

    expect(scheduler.tasks.map((task) => [task.sequence, task.payload['order']])).toEqual([
      [{ key: `slack-thread:${TICKET}`, position: '000000000012.0000' }, { number: 12 }],
      [{ key: `slack-thread:${TICKET}`, position: '000000000012.0001' }, { number: 12 }],
      [{ key: `slack-thread:${TICKET}`, position: '000000000012.0002' }, { number: 12 }],
    ]);
    await order.acknowledge(TICKET, 11);
    for (let number = 1; number < 11; number += 1) await order.acknowledge(TICKET, number);
    expect(await order.settledThrough(TICKET)).toBe(12);
  });

  // ADR-0067 §8: linking and unlinking take a number in the ticket like every fact of it, and the thread ignores them on purpose (shown once the App Home
  // exists, ADR-0066 §7): it schedules nothing and settles the number, so the next update of the thread never waits for it.
  it.each(['escalations.ticket-linked', 'escalations.ticket-unlinked'])('acknowledges the number of %s and schedules nothing', async (type) => {
    const scheduler = new RecordingScheduler();
    const order = new InMemorySlackThreadOrder();
    const event = { ...escalationEnvelope(type, { escalationId: ESCALATION.escalationId, productId: PRODUCT, ticketId: TICKET, windowKey: ESCALATION.escalationId, teamId: TEAM }), ticketSequence: { [TICKET]: 1 } };

    await new SlackThreadEventsHandler(scheduler, () => true, order).handle(event);

    expect(scheduler.tasks).toEqual([]);
    expect(await order.settledThrough(TICKET)).toBe(1);
  });

  it('acknowledges the number of an event while Slack is not connected, so the next one does not wait for it', async () => {
    const order = new InMemorySlackThreadOrder();

    await new SlackThreadEventsHandler(new RecordingScheduler(), () => false, order).handle({ ...envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT }), ticketSequence: { [TICKET]: 1 } });

    expect(await order.settledThrough(TICKET)).toBe(1);
  });

  it('follows exactly the events that are numbered per ticket when recorded, each of which names its tickets', () => {
    const handler = new SlackThreadEventsHandler(new RecordingScheduler(), () => true, new InMemorySlackThreadOrder());
    expect([...handler.eventTypes].sort()).toEqual([...TICKET_THREAD_EVENT_TYPES].sort());
    const schemas: Record<string, unknown> = { ...ticketingEventSchemas, ...escalationsEventSchemas };
    for (const type of TICKET_THREAD_EVENT_TYPES) {
      const shape = (schemas[type] as { shape?: Record<string, unknown> } | undefined)?.shape ?? {};
      expect([type, 'ticketId' in shape || 'ticketIds' in shape]).toEqual([type, true]);
    }
  });

  it('fails an event that breaks its contract for good', async () => {
    await expect(new SlackThreadEventsHandler(new RecordingScheduler(), () => true, new InMemorySlackThreadOrder()).handle(envelope('ticketing.ticket-assigned', { ticketId: 'x' }))).rejects.toThrow(PermanentHandlerError);
  });
});

describe('the Slack post task', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 'task-1', type: POST_SLACK_THREAD_UPDATE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: AT });
  const handlerAnswering = (outcome: ThreadOutcome, seen: Array<[SlackThreadUpdate, string]> = []) =>
    new SlackThreadUpdateTaskHandler({ execute: (update: SlackThreadUpdate, claimant: string) => Promise.resolve(void seen.push([update, claimant])).then(() => outcome) }, new InMemorySlackThreadOrder(), new FakeClock(AT));

  it('posts the update with the task id as the claimant, and completes', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'OPENED', ticketId: TICKET }))).toEqual({ kind: 'COMPLETED' });
    expect(seen).toEqual([[{ kind: 'OPENED', ticketId: TICKET }, 'task-1']]);
  });

  it('accepts the escalation updates and refuses one with an event it does not know', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: PRODUCT }))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RESOLVED' }))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'ASSIGNED' }))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RELEASED', releasedByAgent: true }))).toEqual({ kind: 'COMPLETED' });
    expect(seen.map(([update]) => update)).toEqual([
      { kind: 'TEAM_THREAD', ticketId: TICKET, teamId: PRODUCT },
      { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RESOLVED' },
      { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'ASSIGNED' },
      { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RELEASED', releasedByAgent: true },
    ]);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RELEASED', releasedByAgent: false }))).rejects.toThrow(PermanentHandlerError);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'REOPENED' }))).rejects.toThrow(PermanentHandlerError);
  });

  // ADR-0070 §2: the information steps name their request, a redirection its leg, and a team's copy its team; a task queued before them still parses.
  it('accepts the exact request, the leg and the team of an escalation step, each optional', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    const step = { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'INFORMATION_PROVIDED', requestId: MESSAGE, teamId: PRODUCT };
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run(step))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'REDIRECTED', leg: 2 }))).toEqual({ kind: 'COMPLETED' });
    expect(seen.map(([update]) => update)).toEqual([step, { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'REDIRECTED', leg: 2 }]);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ ...step, leg: 3 }))).rejects.toThrow(PermanentHandlerError);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ ...step, requestId: 'not-an-id' }))).rejects.toThrow(PermanentHandlerError);
  });

  it('accepts the refresh of the parents after a change of the custom field values, with the ticket id only (ADR-0118 §12)', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'FIELDS_CHANGED', ticketId: TICKET }))).toEqual({ kind: 'COMPLETED' });
    expect(seen.map(([update]) => update)).toEqual([{ kind: 'FIELDS_CHANGED', ticketId: TICKET }]);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'FIELDS_CHANGED', ticketId: TICKET, values: ['x'] }))).rejects.toThrow(PermanentHandlerError);
  });

  it('accepts a note of an escalation for either thread (ADR-0056 §3)', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    const note = { kind: 'ESCALATION_NOTE', ticketId: TICKET, escalationId: AGENT, noteId: MESSAGE };
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ ...note, teamId: null }))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ ...note, teamId: PRODUCT }))).toEqual({ kind: 'COMPLETED' });
    expect(seen.map(([update]) => update)).toEqual([{ ...note, teamId: null }, { ...note, teamId: PRODUCT }]);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ ...note, teamId: null, body: 'text' }))).rejects.toThrow(PermanentHandlerError);
  });

  it('pauses without spending an attempt for a wait, and retries a fault', async () => {
    const until = new Date(AT.getTime() + 1_000);
    expect(await handlerAnswering({ kind: 'WAIT', until }).handle(run({ kind: 'OPENED', ticketId: TICKET }))).toEqual({ kind: 'DEFERRED', until });
    expect(await handlerAnswering({ kind: 'RETRY' }).handle(run({ kind: 'OPENED', ticketId: TICKET }))).toEqual({ kind: 'RETRY' });
  });

  it('fails a task whose payload is not an update for good', async () => {
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'OPENED', ticketId: TICKET, body: 'x' }))).rejects.toThrow(PermanentHandlerError);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'OPENED', ticketId: TICKET, order: { number: 0 } }))).rejects.toThrow(PermanentHandlerError);
  });

  // D32: number N waits for every number before it in its ticket, as a pause (no attempt), at most SLACK_THREAD_GAP_WAIT_MS after its first pause.
  describe('in the order of its thread', () => {
    const numbered = (number: number) => run({ kind: 'OPENED', ticketId: TICKET, order: { number } });

    it('posts the first number and any number whose earlier ones settled', async () => {
      const order = new InMemorySlackThreadOrder();
      const seen: Array<[SlackThreadUpdate, string]> = [];
      const handler = new SlackThreadUpdateTaskHandler({ execute: (update: SlackThreadUpdate) => Promise.resolve(void seen.push([update, 'x'])).then(() => ({ kind: 'DONE' }) as const) }, order, new FakeClock(AT));

      expect(await handler.handle(numbered(1))).toEqual({ kind: 'COMPLETED' });
      await order.acknowledge(TICKET, 1);
      expect(await handler.handle(numbered(2))).toEqual({ kind: 'COMPLETED' });
      expect(seen.map(([update]) => update)).toEqual([{ kind: 'OPENED', ticketId: TICKET }, { kind: 'OPENED', ticketId: TICKET }]);
    });

    it('pauses while an earlier number has not settled, for at most the bound counted from its first pause', async () => {
      const clock = new FakeClock(AT);
      const seen: Array<[SlackThreadUpdate, string]> = [];
      const handler = new SlackThreadUpdateTaskHandler({ execute: (update: SlackThreadUpdate) => Promise.resolve(void seen.push([update, 'x'])).then(() => ({ kind: 'DONE' }) as const) }, new InMemorySlackThreadOrder(), clock);
      const waiting = (deferredSince: Date) => ({ ...numbered(2), deferredSince });

      expect(await handler.handle(numbered(2))).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + SLACK_THREAD_GAP_POLL_MS) });
      clock.advance({ milliseconds: SLACK_THREAD_GAP_WAIT_MS - 500 });
      expect(await handler.handle(waiting(AT))).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + SLACK_THREAD_GAP_WAIT_MS) });
      expect(seen).toEqual([]);

      clock.advance({ milliseconds: 500 });
      expect(await handler.handle(waiting(AT))).toEqual({ kind: 'COMPLETED' });
      expect(seen).toHaveLength(1);
    });

    it('still waits when its event was recorded longer ago than the bound (a backlog before the consumer), since it has not waited yet', async () => {
      const clock = new FakeClock(new Date(AT.getTime() + 5 * SLACK_THREAD_GAP_WAIT_MS));
      const seen: Array<[SlackThreadUpdate, string]> = [];
      const handler = new SlackThreadUpdateTaskHandler({ execute: (update: SlackThreadUpdate) => Promise.resolve(void seen.push([update, 'x'])).then(() => ({ kind: 'DONE' }) as const) }, new InMemorySlackThreadOrder(), clock);

      expect(await handler.handle(numbered(2))).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + SLACK_THREAD_GAP_POLL_MS) });
      expect(seen).toEqual([]);
    });
  });
});
