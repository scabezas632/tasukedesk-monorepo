import { escalationsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RefreshEscalationQueueOrder } from '../../application/refresh-escalation-queue-order.js';

const PRIORITY_CHANGED = 'ticketing.ticket-priority-changed';
const SUBJECT_CHANGED = 'ticketing.ticket-subject-changed';
const OPENED = 'escalations.escalation-opened';
const LINKED = 'escalations.ticket-linked';
const UNLINKED = 'escalations.ticket-unlinked';

/**
 * ADR-0161 §9: keeps the copy of the first ticket of the escalations (the rank of its priority and its subject) that the lists sort by. A priority or subject
 * change of a ticket refreshes every escalation whose FIRST ticket it is, open or closed; an escalation that opened, or that linked or unlinked a ticket, refreshes
 * its own. The refresh reads the ticket now, so a late or repeated event never writes an older value; the inbox drops a redelivery of the same event. Its own
 * consumer name, so it never shares the inbox key of another handler of the same events.
 */
export class EscalationQueueOrderHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-queue-order-copy';
  readonly eventTypes = [PRIORITY_CHANGED, SUBJECT_CHANGED, OPENED, LINKED, UNLINKED] as const;

  constructor(private readonly refresh: RefreshEscalationQueueOrder) {}

  async handle(event: EventEnvelope): Promise<void> {
    switch (event.type) {
      case PRIORITY_CHANGED:
        await this.refresh.forTicket(this.parse(ticketingEventSchemas[PRIORITY_CHANGED].safeParse(event.payload), event.type).ticketId);
        return;
      case SUBJECT_CHANGED:
        await this.refresh.forTicket(this.parse(ticketingEventSchemas[SUBJECT_CHANGED].safeParse(event.payload), event.type).ticketId);
        return;
      case OPENED:
        await this.refresh.forEscalation(this.parse(escalationsEventSchemas[OPENED].safeParse(event.payload), event.type).escalationId);
        return;
      case LINKED:
        await this.refresh.forEscalation(this.parse(escalationsEventSchemas[LINKED].safeParse(event.payload), event.type).escalationId);
        return;
      case UNLINKED:
        await this.refresh.forEscalation(this.parse(escalationsEventSchemas[UNLINKED].safeParse(event.payload), event.type).escalationId);
        return;
      default:
        return; // not an event of this consumer
    }
  }

  private parse<T>(result: { success: true; data: T } | { success: false }, type: string): T {
    if (!result.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    return result.data;
  }
}
