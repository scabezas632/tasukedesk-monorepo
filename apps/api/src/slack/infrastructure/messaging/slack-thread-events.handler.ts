import { escalationsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler, TaskSequence } from '../../../shared/application/scheduler.js';
import type { SlackThreadUpdate } from '../../application/post-slack-thread-update.js';
import type { EscalationStep, SlackThreadOrder } from '../../application/ports/slack-threads.js';

/** The task that posts one update to its thread (ADR-0054 §8: through the scheduler, at each channel's pace, waiting out a 429). */
export const POST_SLACK_THREAD_UPDATE_TASK = 'slack.post-thread-update';

const EVENTS = [
  'ticketing.ticket-opened',
  'ticketing.ticket-triaged',
  'ticketing.ticket-assigned',
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-discarded',
  'ticketing.customer-message-added',
  'ticketing.internal-note-added',
  'ticketing.reply-delivered',
  // ADR-0118 §12: edits the parents already posted with the shared values now.
  'ticketing.ticket-custom-fields-changed',
] as const;
type ThreadEvent = (typeof EVENTS)[number];

/** SP-18: the escalations events a ticket's thread tells, each as the step it is; opening and redirecting also open the thread in the team's channel. */
const ESCALATION_EVENTS = {
  'escalations.escalation-opened': 'OPENED',
  'escalations.escalation-taken': 'TAKEN',
  'escalations.escalation-assigned': 'ASSIGNED',
  'escalations.information-requested': 'INFORMATION_REQUESTED',
  'escalations.information-provided': 'INFORMATION_PROVIDED',
  'escalations.escalation-redirected': 'REDIRECTED',
  'escalations.escalation-resolved': 'RESOLVED',
  'escalations.escalation-returned': 'RETURNED',
  'escalations.escalation-released': 'RELEASED',
} as const satisfies Record<string, EscalationStep>;
type EscalationEvent = keyof typeof ESCALATION_EVENTS;
const isEscalationEvent = (type: string): type is EscalationEvent => Object.hasOwn(ESCALATION_EVENTS, type);
const NOTE_ADDED = 'escalations.note-added';
/**
 * ADR-0067 §8: linking and unlinking a ticket take a number in its thread like every fact of the ticket, and the thread ignores them ON PURPOSE: they are
 * shown in Slack once the App Home exists (ADR-0066 §7). Consumed here only so that their numbers are acknowledged and the next update never waits for them.
 */
const IGNORED_EVENTS = ['escalations.ticket-linked', 'escalations.ticket-unlinked'] as const;
const isIgnored = (type: string): boolean => (IGNORED_EVENTS as readonly string[]).includes(type);

/** ADR-0056 §3: a note of an escalation is mirrored into each linked ticket's thread of the product channel and of the team channel. */
function noteUpdatesOf(payload: unknown): SlackThreadUpdate[] {
  const parsed = escalationsEventSchemas[NOTE_ADDED].safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${NOTE_ADDED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  const { escalationId, noteId, ticketIds, teamId } = parsed.data;
  return ticketIds.flatMap((ticketId): SlackThreadUpdate[] => [
    { kind: 'ESCALATION_NOTE', ticketId, escalationId, noteId, teamId: null },
    { kind: 'ESCALATION_NOTE', ticketId, escalationId, noteId, teamId },
  ]);
}

/**
 * ADR-0070 §2: the steps also told in the ticket's thread of the team's channel (only while the organization shows message content: decided when posting). A
 * release by a person also goes there, whatever the setting (ADR-0071 §9).
 */
const TEAM_STEPS: ReadonlySet<EscalationStep> = new Set<EscalationStep>(['OPENED', 'REDIRECTED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED']);

/**
 * The updates an escalation event makes: one per linked ticket, and the thread of each ticket in the team's channel when the escalation reached a team. ADR-0070
 * §2: an information step carries its request and a redirection its leg (the ids the event already has, never a text), and the steps the team must read get a
 * copy for the team's thread, which posts nothing while the organization does not show message content.
 */
function escalationUpdatesOf(type: EscalationEvent, payload: unknown): SlackThreadUpdate[] {
  const parsed = (escalationsEventSchemas[type] as z.ZodType).safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  const { escalationId, ticketIds, teamId, requestId, redirectCount, releasedBy } = parsed.data as {
    escalationId: string;
    ticketIds: string[];
    teamId: string;
    requestId?: string;
    redirectCount?: number;
    releasedBy?: string | null;
  };
  const event = ESCALATION_EVENTS[type];
  const reachesTeam = type === 'escalations.escalation-opened' || type === 'escalations.escalation-redirected';
  // ADR-0071 §9: a release by a person (never the system's) is a warning, told also to the team that must take it.
  const byAgent = type === 'escalations.escalation-released' && typeof releasedBy === 'string';
  const exact = { ...(requestId === undefined ? {} : { requestId }), ...(redirectCount === undefined ? {} : { leg: redirectCount }), ...(byAgent ? { releasedByAgent: true as const } : {}) };
  return ticketIds.flatMap((ticketId): SlackThreadUpdate[] => [
    ...(reachesTeam ? [{ kind: 'TEAM_THREAD' as const, ticketId, teamId }] : []),
    { kind: 'ESCALATION', ticketId, escalationId, event, ...exact },
    ...(TEAM_STEPS.has(event) || byAgent ? [{ kind: 'ESCALATION' as const, ticketId, escalationId, event, ...exact, teamId }] : []),
  ]);
}

/**
 * The updates of one ticket's thread post one at a time, in the order their events were recorded, whatever instant they are due at and whichever consumer
 * scheduled them. D32: the event carries its number in the ticket (`ticketSequence`, given in the transaction that recorded it), zero-padded so that its
 * text sorts as the number does; the index orders the updates of one event. The key is the ticket: every thread of a ticket (product, triage and team
 * channels) keeps that one order. An event recorded without a number (none is, since D32) falls back to its UUIDv7 id, which sorts after every number.
 */
const inThreadOrder = (event: EventEnvelope, update: SlackThreadUpdate, index: number): TaskSequence => {
  const number = event.ticketSequence?.[update.ticketId];
  const step = String(index).padStart(4, '0');
  return { key: `slack-thread:${update.ticketId}`, position: number === undefined ? `~${event.id}.${step}` : `${String(number).padStart(12, '0')}.${step}` };
};

/** What the post task needs to wait for the numbers before its own (D32): its number in the ticket. */
const orderOf = (event: EventEnvelope, update: SlackThreadUpdate): { readonly order?: { readonly number: number } } => {
  const number = event.ticketSequence?.[update.ticketId];
  return number === undefined ? {} : { order: { number } };
};

const parse = <T extends ThreadEvent>(type: T, payload: unknown): z.infer<(typeof ticketingEventSchemas)[T]> => {
  const parsed = (ticketingEventSchemas[type] as z.ZodType).safeParse(payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  return parsed.data as z.infer<(typeof ticketingEventSchemas)[T]>;
};

/** The update an event makes in the ticket's thread: ids and closed facts only, as the event carries them. */
export function threadUpdateOf(event: EventEnvelope): SlackThreadUpdate {
  if (!(EVENTS as readonly string[]).includes(event.type)) throw new PermanentHandlerError(`${event.type} is not an event a Slack thread follows`, 'UNSUPPORTED_EVENT');
  const type = event.type as ThreadEvent;
  switch (type) {
    case 'ticketing.ticket-opened':
      return { kind: 'OPENED', ticketId: parse(type, event.payload).ticketId };
    case 'ticketing.ticket-triaged':
      return { kind: 'TRIAGED', ticketId: parse(type, event.payload).ticketId };
    case 'ticketing.ticket-assigned':
      return { kind: 'ASSIGNED', ticketId: parse(type, event.payload).ticketId };
    case 'ticketing.ticket-status-changed': {
      const changed = parse(type, event.payload);
      return { kind: 'STATUS_CHANGED', ticketId: changed.ticketId, to: changed.to };
    }
    case 'ticketing.ticket-reopened':
      return { kind: 'REOPENED', ticketId: parse(type, event.payload).ticketId };
    case 'ticketing.ticket-discarded':
      return { kind: 'DISCARDED', ticketId: parse(type, event.payload).ticketId };
    case 'ticketing.customer-message-added': {
      const added = parse(type, event.payload);
      return { kind: 'CUSTOMER_MESSAGE', ticketId: added.ticketId, messageId: added.messageId };
    }
    case 'ticketing.internal-note-added': {
      const added = parse(type, event.payload);
      return { kind: 'INTERNAL_NOTE', ticketId: added.ticketId, messageId: added.messageId };
    }
    case 'ticketing.reply-delivered': {
      const delivered = parse(type, event.payload);
      return { kind: 'REPLY_SENT', ticketId: delivered.ticketId, messageId: delivered.messageId };
    }
    case 'ticketing.ticket-custom-fields-changed':
      return { kind: 'FIELDS_CHANGED', ticketId: parse(type, event.payload).ticketId }; // never the values: the task reads them when it edits
  }
}

/**
 * docs/06, ADR-0054 §8: the ticketing events a Slack thread follows, read from the outbox once they happened. Each one schedules one post task, inside this
 * consumer's inbox transaction, so a redelivered event schedules nothing more. A reply to the customer is mirrored on `ReplyDelivered`, never on scheduling
 * (golden rule 4). Without a Slack app nothing is scheduled (ADR-0037). SP-18: the escalations events open the ticket's thread in the channel of the team an
 * escalation reaches, and tell each step in the ticket's thread (internal channels only: `PostSlackThreadUpdate` decides).
 */
export class SlackThreadEventsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'slack-threads';
  readonly eventTypes = [...EVENTS, ...(Object.keys(ESCALATION_EVENTS) as EscalationEvent[]), NOTE_ADDED, ...IGNORED_EVENTS];

  constructor(
    private readonly scheduler: Scheduler,
    private readonly connected: () => boolean,
    private readonly order: SlackThreadOrder,
  ) {}

  /**
   * Schedules the posts of the event, then acknowledges its number in each ticket (D32), in the same inbox transaction: whether it scheduled posts or none
   * (Slack not connected), the number is settled, so the next one never waits for it.
   */
  async handle(event: EventEnvelope): Promise<void> {
    if (this.connected() && !isIgnored(event.type)) {
      const updates = event.type === NOTE_ADDED ? noteUpdatesOf(event.payload) : isEscalationEvent(event.type) ? escalationUpdatesOf(event.type, event.payload) : [threadUpdateOf(event)];
      for (const [index, update] of updates.entries()) {
        await this.scheduler.schedule({
          type: POST_SLACK_THREAD_UPDATE_TASK,
          payload: { ...update, ...orderOf(event, update) },
          runAt: event.occurredAt,
          sequence: inThreadOrder(event, update, index),
        });
      }
    }
    for (const [ticketId, number] of Object.entries(event.ticketSequence ?? {})) await this.order.acknowledge(ticketId, number);
  }
}
