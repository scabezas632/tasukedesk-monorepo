import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isCausedByAutomation } from '../../application/automation-rule-executor.js';
import type { RunEventRules } from '../../application/run-event-rules.js';
import { AutomationEvent } from '../../domain/automation-rule.js';

/**
 * ADR-0085 §1: the ticket's events each trigger of a rule by event stands for. A change of status is any of them, between two statuses of one category too,
 * and the customer's reopening (clarification of 2026-10-24). «Una derivación se creó» is the opening of the ticket's escalation window, once per window. An
 * imported ticket records `ticket-imported`, never `ticket-opened`, so no rule of a new ticket runs on it (ADR-0078 §2).
 */
const TRIGGERS: Readonly<Record<string, AutomationEvent>> = {
  'ticketing.ticket-opened': AutomationEvent.TICKET_CREATED,
  'ticketing.customer-message-added': AutomationEvent.CUSTOMER_REPLIED,
  'ticketing.ticket-status-changed': AutomationEvent.STATUS_CHANGED,
  'ticketing.ticket-reopened': AutomationEvent.STATUS_CHANGED,
  'ticketing.ticket-assigned': AutomationEvent.ASSIGNEE_CHANGED,
  'ticketing.ticket-unassigned': AutomationEvent.ASSIGNEE_CHANGED,
  'ticketing.ticket-priority-changed': AutomationEvent.PRIORITY_CHANGED,
  'ticketing.ticket-topic-changed': AutomationEvent.TOPIC_CHANGED,
  'ticketing.sla-breached': AutomationEvent.SLA_BREACHED,
  'ticketing.escalation-window-opened': AutomationEvent.ESCALATION_CREATED,
};

/**
 * Runs the rules by event of a ticket's product on each of those events (ADR-0085 §4), inside the inbox of its consumer: a redelivered event runs nothing
 * again, and the whole pass (the changes, the notes, the runs, the tally) commits with the inbox row. A conflicting write throws and the event is handled
 * again on the ticket as it is then. Never on an event an automation caused (`isCausedByAutomation`): what a rule does triggers no rule.
 */
export class AutomationEventRulesHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-event-rules';
  readonly eventTypes = Object.keys(TRIGGERS);

  constructor(private readonly rules: Pick<RunEventRules, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    const trigger = TRIGGERS[event.type];
    if (trigger === undefined || isCausedByAutomation(event)) return;
    if (event.productId === null) return; // a ticket in triage has no product, so no rules
    const ticketId = typeof event.payload['ticketId'] === 'string' ? canonicalUuid(event.payload['ticketId']) : undefined;
    if (ticketId === undefined) throw new PermanentHandlerError(`The payload of ${event.type} has no ticket`, 'INVALID_PAYLOAD'); // its contract has one
    await this.rules.execute({ tenantId: event.tenantId, event: trigger, ticketId, productId: event.productId, triggerEventId: event.id });
  }
}
