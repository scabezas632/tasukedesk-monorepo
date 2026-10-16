import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduleTask, Scheduler } from '../../../../shared/application/scheduler.js';
import type { SlackThreadUpdate, ThreadOutcome } from '../../../application/post-slack-thread-update.js';
import { POST_SLACK_THREAD_UPDATE_TASK, SlackThreadEventsHandler } from '../slack-thread-events.handler.js';
import { SlackThreadUpdateTaskHandler } from '../slack-thread-update.task-handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const AT = new Date('2026-10-13T12:00:00.000Z');
const EVENT = '00000000-0000-7000-8000-0000000000f1';
/** The updates of one ticket's thread post in the order their events happened (event ids are UUIDv7), whatever instant they are due at. */
const inThreadOrder = (index: number) => ({ key: `slack-thread:${TICKET}`, position: `${EVENT}.${String(index).padStart(4, '0')}` });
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
  ])('schedules the post of %s, with ids only', async (type, payload, update) => {
    const scheduler = new RecordingScheduler();

    await new SlackThreadEventsHandler(scheduler, () => true).handle(envelope(type, payload));

    expect(scheduler.tasks).toEqual([{ type: POST_SLACK_THREAD_UPDATE_TASK, payload: update, runAt: AT, sequence: inThreadOrder(0) }]);
  });

  // SP-18 (docs/06): an escalation opens the thread of the ticket in the channel of the team it reaches, and every step of it is told in the ticket's thread.
  const TEAM = '00000000-0000-7000-8000-0000000000b2';
  const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b3';
  const ESCALATION = { escalationId: '00000000-0000-7000-8000-0000000000e9', productId: PRODUCT, ticketIds: [TICKET] };
  const escalationEnvelope = (type: string, payload: Record<string, unknown>) => ({ ...envelope(type, payload), aggregateType: 'Escalation', aggregateId: ESCALATION.escalationId });
  it.each([
    ['escalations.escalation-opened', { ...ESCALATION, ownerTeamId: OTHER_TEAM, teamId: TEAM, level: 2 }, [{ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'OPENED' }]],
    ['escalations.escalation-redirected', { ...ESCALATION, fromTeamId: OTHER_TEAM, teamId: TEAM, level: 3, redirectCount: 1 }, [{ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'REDIRECTED' }]],
    ['escalations.escalation-taken', { ...ESCALATION, teamId: TEAM, level: 2, agentId: AGENT }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'TAKEN' }]],
    ['escalations.information-requested', { ...ESCALATION, ownerTeamId: OTHER_TEAM, teamId: TEAM, level: 2, requestId: MESSAGE }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_REQUESTED' }]],
    ['escalations.information-provided', { ...ESCALATION, teamId: TEAM, level: 2, requestId: MESSAGE }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'INFORMATION_PROVIDED' }]],
    ['escalations.escalation-resolved', { ...ESCALATION, teamId: TEAM, level: 2 }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RESOLVED' }]],
    ['escalations.escalation-returned', { ...ESCALATION, teamId: TEAM, level: 2 }, [{ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION.escalationId, event: 'RETURNED' }]],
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
    await new SlackThreadEventsHandler(scheduler, () => true).handle(escalationEnvelope(type, payload));
    expect(scheduler.tasks).toEqual(updates.map((update, index) => ({ type: POST_SLACK_THREAD_UPDATE_TASK, payload: update, runAt: AT, sequence: inThreadOrder(index) })));
  });

  it('subscribes to a reply on its delivery, never on its scheduling (golden rule 4)', () => {
    const handler = new SlackThreadEventsHandler(new RecordingScheduler(), () => true);
    expect(handler.eventTypes).toContain('ticketing.reply-delivered');
    expect(handler.eventTypes).not.toContain('ticketing.reply-scheduled');
  });

  it('schedules nothing while Slack is not connected (ADR-0037)', async () => {
    const scheduler = new RecordingScheduler();

    await new SlackThreadEventsHandler(scheduler, () => false).handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT }));

    expect(scheduler.tasks).toEqual([]);
  });

  it('fails an event that breaks its contract for good', async () => {
    await expect(new SlackThreadEventsHandler(new RecordingScheduler(), () => true).handle(envelope('ticketing.ticket-assigned', { ticketId: 'x' }))).rejects.toThrow(PermanentHandlerError);
  });
});

describe('the Slack post task', () => {
  const run = (payload: Record<string, unknown>) => ({ id: 'task-1', type: POST_SLACK_THREAD_UPDATE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: AT });
  const handlerAnswering = (outcome: ThreadOutcome, seen: Array<[SlackThreadUpdate, string]> = []) =>
    new SlackThreadUpdateTaskHandler({ execute: (update: SlackThreadUpdate, claimant: string) => Promise.resolve(void seen.push([update, claimant])).then(() => outcome) });

  it('posts the update with the task id as the claimant, and completes', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'OPENED', ticketId: TICKET }))).toEqual({ kind: 'COMPLETED' });
    expect(seen).toEqual([[{ kind: 'OPENED', ticketId: TICKET }, 'task-1']]);
  });

  it('accepts the escalation updates and refuses one with an event it does not know', async () => {
    const seen: Array<[SlackThreadUpdate, string]> = [];
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: PRODUCT }))).toEqual({ kind: 'COMPLETED' });
    expect(await handlerAnswering({ kind: 'DONE' }, seen).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RESOLVED' }))).toEqual({ kind: 'COMPLETED' });
    expect(seen.map(([update]) => update)).toEqual([{ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: PRODUCT }, { kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'RESOLVED' }]);
    await expect(handlerAnswering({ kind: 'DONE' }).handle(run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: AGENT, event: 'REOPENED' }))).rejects.toThrow(PermanentHandlerError);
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
  });
});
