import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { RearmTimeRules } from '../../application/rearm-time-rules.js';

/**
 * ADR-0085 §4: the events of a ticket that change something the condition of a rule by time reads: its status (any change, a reopening, a discard and a
 * restore), its assignee, priority, topic, company, tags and custom field values, and the standing of its SLA clocks (at risk, breached, met by the first reply, resumed by the
 * customer). The channel and the owner team never change.
 */
const TICKET_CHANGES = [
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-assigned',
  'ticketing.ticket-unassigned',
  'ticketing.ticket-priority-changed',
  'ticketing.ticket-topic-changed',
  'ticketing.ticket-company-changed',
  'ticketing.ticket-discarded',
  'ticketing.ticket-restored',
  'ticketing.sla-at-risk',
  'ticketing.sla-breached',
  'ticketing.reply-delivered',
  'ticketing.customer-message-added',
  // ADR-0091 §5: a change of the ticket's tags counts as a change of the ticket.
  'ticketing.ticket-tags-changed',
  // ADR-0118 §13: a change of the custom field values, which a condition may test.
  'ticketing.ticket-custom-fields-changed',
];

/** ADR-0091 §5: a change of the tags of a company in a product counts as a change of each of its tickets there. */
const COMPANY_TAGS_CHANGED = 'products.company-tags-changed';

/**
 * Re-arms the rules by time of a ticket on each change of it (ADR-0085 §4, «sin repetirse»): «que deje de cumplirse se registra cuando el ticket cambia, no
 * en la revisión por hora». Every change counts, a rule's own included: what made the condition stop holding does not matter. Inside the inbox of its consumer.
 */
export class AutomationTimeRulesRearmHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-time-rules-rearm';
  readonly eventTypes = [...TICKET_CHANGES, COMPANY_TAGS_CHANGED];

  constructor(private readonly rearm: Pick<RearmTimeRules, 'execute' | 'executeForCompany'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === COMPANY_TAGS_CHANGED) return this.rearmCompany(event);
    if (!TICKET_CHANGES.includes(event.type)) return;
    const ticketId = typeof event.payload['ticketId'] === 'string' ? canonicalUuid(event.payload['ticketId']) : undefined;
    if (ticketId === undefined) throw new PermanentHandlerError(`The payload of ${event.type} has no ticket`, 'INVALID_PAYLOAD'); // its contract has one
    await this.rearm.execute({ ticketId });
  }

  private async rearmCompany(event: EventEnvelope): Promise<void> {
    const id = (key: string): string | undefined => (typeof event.payload[key] === 'string' ? canonicalUuid(event.payload[key]) : undefined);
    const [productId, companyId] = [id('productId'), id('companyId')];
    if (productId === undefined || companyId === undefined) throw new PermanentHandlerError(`The payload of ${event.type} has no company or product`, 'INVALID_PAYLOAD'); // its contract has both
    await this.rearm.executeForCompany({ productId, companyId });
  }
}
