import { ticketingEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { SlackThreadUpdate } from '../../application/post-slack-thread-update.js';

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
] as const;
type ThreadEvent = (typeof EVENTS)[number];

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
  }
}

/**
 * docs/06, ADR-0054 §8: the ticketing events a Slack thread follows, read from the outbox once they happened. Each one schedules one post task, inside this
 * consumer's inbox transaction, so a redelivered event schedules nothing more. A reply to the customer is mirrored on `ReplyDelivered`, never on scheduling
 * (golden rule 4). Without a Slack app nothing is scheduled (ADR-0037). Escalation threads in a team's channel wait for the escalations context (Phase 3):
 * no such event exists yet, so none is subscribed to.
 */
export class SlackThreadEventsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'slack-threads';
  readonly eventTypes = EVENTS;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly connected: () => boolean,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!this.connected()) return;
    await this.scheduler.schedule({ type: POST_SLACK_THREAD_UPDATE_TASK, payload: { ...threadUpdateOf(event) }, runAt: event.occurredAt });
  }
}
