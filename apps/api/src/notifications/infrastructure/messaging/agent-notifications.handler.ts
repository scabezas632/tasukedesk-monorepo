import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { NotificationTrigger, NotifyAgents } from '../../application/notify-agents.js';

const ASSIGNED = 'ticketing.ticket-assigned';
const CUSTOMER_MESSAGE = 'ticketing.customer-message-added';
const SLA_AT_RISK = 'ticketing.sla-at-risk';
const SLA_BREACHED = 'ticketing.sla-breached';
const REPLY_BOUNCED = 'ticketing.reply-bounced';
const REASON = 'agent-notifications';

/** The trigger an event carries, or `undefined` when its payload breaks the contract of its type. */
function triggerOf(event: EventEnvelope): NotificationTrigger | undefined {
  if (event.type === ASSIGNED) {
    const payload = ticketingEventSchemas[ASSIGNED].safeParse(event.payload);
    return payload.success ? { kind: 'TICKET_ASSIGNED', ticketId: payload.data.ticketId, assigneeId: payload.data.to, by: event.actor } : undefined;
  }
  if (event.type === SLA_AT_RISK || event.type === SLA_BREACHED) {
    const payload = ticketingEventSchemas[event.type].safeParse(event.payload);
    return payload.success ? { kind: event.type === SLA_AT_RISK ? 'SLA_AT_RISK' : 'SLA_BREACHED', ticketId: payload.data.ticketId, clock: payload.data.clock } : undefined;
  }
  if (event.type === REPLY_BOUNCED) {
    const payload = ticketingEventSchemas[REPLY_BOUNCED].safeParse(event.payload);
    return payload.success ? { kind: 'REPLY_BOUNCED', ticketId: payload.data.ticketId, authorId: payload.data.authorId, bounceCode: payload.data.reason } : undefined;
  }
  const payload = ticketingEventSchemas[CUSTOMER_MESSAGE].safeParse(event.payload);
  return payload.success ? { kind: 'CUSTOMER_MESSAGE', ticketId: payload.data.ticketId } : undefined;
}

/**
 * The personal notices of the panel (SP-17) from ticketing's events: a ticket assigned to an agent, a public customer message (the contract of the event admits
 * PUBLIC only, golden rule 2), a customer clock at risk or breached (ADR-0058 §5), and a reply that bounced (ADR-0061 §7). It only translates the event into a command of the system (golden rule 3); `NotifyAgents` and its policy decide who hears of it. The
 * inbox of this consumer keeps one effect per event, and the store keeps one notice per recipient and event besides. A payload that breaks its contract fails for
 * good; anything the store throws is retried.
 */
export class AgentNotificationsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'notifications-agent';
  readonly eventTypes = [ASSIGNED, CUSTOMER_MESSAGE, SLA_AT_RISK, SLA_BREACHED, REPLY_BOUNCED] as const;

  constructor(private readonly notify: NotifyAgents) {}

  async handle(event: EventEnvelope): Promise<void> {
    const trigger = triggerOf(event);
    if (trigger === undefined) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.notify.execute({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, sourceEventId: event.id, trigger });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }
}
