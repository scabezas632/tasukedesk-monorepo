import { ticketingEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import type { NotifyAgents, NotificationTrigger } from '../../../notifications/application/notify-agents.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { TicketDependencyRepository } from '../../domain/ticket-dependency.repository.js';

const RESOLVED = 'ticketing.ticket-dependency-resolved';
const DELIVERED = 'ticketing.reply-delivered';
const ORIGIN_ENDED = 'ticketing.origin-ticket-ended';
const REASON = 'internal-request-notifications';

/**
 * ADR-0110 §3 and §5: the personal notices of an internal request, told to its interlocutor (the origin ticket's assignee when the event is handled, else who
 * opened the request; `NotificationPolicy` decides, and never tells the actor of their own act). `INTERNAL_REQUEST_RESOLVED` follows the dependency's resolution;
 * `INTERNAL_REQUEST_REPLIED` follows the DELIVERY of a reply on the dependent ticket (golden rule 4: never its scheduling), with its author as the actor. Both point
 * at the origin ticket, the one the recipient reads, and carry its number and product only, never a word of the reply (golden rule 7). A reply on a ticket that
 * no internal request opened tells nobody.
 *
 * ADR-0154 §2: `INTERNAL_REQUEST_ORIGIN_ENDED` follows the FIRST time the origin ticket ends (`first`: a later end, SOLVED then CLOSED, tells nobody). It points at the DEPENDENT
 * ticket, the one its recipients read, and names the origin ticket by id: `NotifyAgents` reads its number and product, never its subject or messages. The actor is
 * `endedBy`, who ended the origin ticket (the event's own actor is the system that follows it), so `NotificationPolicy` never tells them. One notice per recipient and event: the inbox of this consumer and the store's key both hold it.
 */
export class InternalRequestNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-internal-request-notifications';
  readonly eventTypes = [RESOLVED, DELIVERED, ORIGIN_ENDED] as const;

  constructor(
    private readonly notify: NotifyAgents,
    private readonly dependencies: TicketDependencyRepository,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const trigger = await this.triggerOf(event);
    if (trigger === undefined) return;
    const result = await this.notify.execute({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, sourceEventId: event.id, trigger });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }

  private async triggerOf(event: EventEnvelope): Promise<NotificationTrigger | undefined> {
    if (event.type === RESOLVED) {
      const { dependentTicketId } = parse(event, RESOLVED);
      const dependency = await this.dependencies.findByDependentTicket(dependentTicketId);
      if (dependency.isNone()) return undefined;
      const { originTicketId, openedBy } = dependency.unwrap().toSnapshot();
      return { kind: 'INTERNAL_REQUEST_RESOLVED', ticketId: originTicketId, openedBy, by: event.actor };
    }
    if (event.type === DELIVERED) {
      const { ticketId, authorId } = parse(event, DELIVERED);
      const dependency = await this.dependencies.findByDependentTicket(ticketId);
      if (dependency.isNone()) return undefined;
      const { originTicketId, openedBy } = dependency.unwrap().toSnapshot();
      return { kind: 'INTERNAL_REQUEST_REPLIED', ticketId: originTicketId, openedBy, by: { type: 'AGENT', id: authorId } };
    }
    if (event.type === ORIGIN_ENDED) {
      const { originTicketId, dependentTicketId, state, first, endedBy } = parse(event, ORIGIN_ENDED);
      if (!first) return undefined;
      return { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticketId: dependentTicketId, originTicketId, state, by: endedBy };
    }
    return undefined;
  }
}

function parse<T extends typeof RESOLVED | typeof DELIVERED | typeof ORIGIN_ENDED>(event: EventEnvelope, type: T): z.infer<(typeof ticketingEventSchemas)[T]> {
  const parsed = (ticketingEventSchemas[type] as z.ZodType).safeParse(event.payload);
  if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
  return parsed.data as z.infer<(typeof ticketingEventSchemas)[T]>;
}
