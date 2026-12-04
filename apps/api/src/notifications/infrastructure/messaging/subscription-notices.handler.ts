import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { NotifySubscribers, SubscriptionTrigger } from '../../application/notify-subscribers.js';

const TICKET_OPENED = 'ticketing.ticket-opened';
const TICKET_TRIAGED = 'ticketing.ticket-triaged';
const TICKET_COMPANY_CHANGED = 'ticketing.ticket-company-changed';
const REASON = 'subscription-notices';

/** The trigger an event carries, `undefined` when its payload breaks the contract of its type, or `null` when the event tells nobody. */
function triggerOf(event: EventEnvelope): SubscriptionTrigger | null | undefined {
  if (event.type === TICKET_OPENED) {
    const payload = ticketingEventSchemas[TICKET_OPENED].safeParse(event.payload);
    // Any ticket that is born (new, follow-up, split, moved) tells the followers of its contact and company at that moment. An imported one (`ticket-imported`) is another event.
    return payload.success ? { kind: 'TICKET_OPENED', ticketId: payload.data.ticketId } : undefined;
  }
  if (event.type === TICKET_TRIAGED) {
    const payload = ticketingEventSchemas[TICKET_TRIAGED].safeParse(event.payload);
    // A ticket born in triage told nobody: it opens in its product when it is classified into one (ADR-0140 §2), with the contact and company it has then.
    return payload.success ? { kind: 'TICKET_OPENED', ticketId: payload.data.ticketId } : undefined;
  }
  const payload = ticketingEventSchemas[TICKET_COMPANY_CHANGED].safeParse(event.payload);
  if (!payload.success) return undefined;
  // A ticket that takes a company tells that company's followers. Losing the company (`to: null`) tells nobody, and neither do those who follow the one it left.
  return payload.data.to === null ? null : { kind: 'TICKET_COMPANY_LINKED', ticketId: payload.data.ticketId, companyId: payload.data.to };
}

/**
 * ADR-0140 §2: the `SUBSCRIPTION_TICKET` notices of the agents who follow a contact or a company, from ticketing's events: a ticket opens (`ticketing.ticket-opened`, or
 * `ticketing.ticket-triaged` for one classified out of triage) or an existing one is linked to a company (`ticketing.ticket-company-changed`). It only translates the event into a command of the system (golden rule 3), with who caused it;
 * `NotifySubscribers` decides who hears of it. Its own consumer, so its inbox is apart from the other notices'. A payload that breaks its contract fails for good;
 * anything the store throws is retried.
 */
export class SubscriptionNoticesHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'notifications-subscriptions';
  readonly eventTypes = [TICKET_OPENED, TICKET_TRIAGED, TICKET_COMPANY_CHANGED] as const;

  constructor(private readonly notify: NotifySubscribers) {}

  async handle(event: EventEnvelope): Promise<void> {
    const trigger = triggerOf(event);
    if (trigger === undefined) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    if (trigger === null) return;
    const result = await this.notify.execute({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, sourceEventId: event.id, trigger, causedBy: event.actor });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }
}
