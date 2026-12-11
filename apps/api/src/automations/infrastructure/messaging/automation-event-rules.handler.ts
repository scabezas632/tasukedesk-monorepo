import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isCausedByWorkflowMigration } from '../../../shared/kernel/workflow-migration.js';
import { isCausedByAutomation } from '../../application/automation-rule-executor.js';
import type { RunEventRules } from '../../application/run-event-rules.js';
import { AutomationEvent } from '../../domain/automation-rule.js';

/**
 * ADR-0085 §1: the ticket's events each trigger of a rule by event stands for. A change of status is any of them, between two statuses of one category too,
 * and the customer's reopening (clarification of 2026-10-24). «Una derivación se creó» is the opening of the ticket's escalation window, once per window. An
 * imported ticket records `ticket-imported`, never `ticket-opened`, so no rule of a new ticket runs on it (ADR-0078 §2).
 *
 * ADR-0095 sections 6 and 10: a ticket a move opened runs «ticket creado por un movimiento» on its `ticket-moved-to-product` and no «ticket creado» on its
 * `ticket-opened` (the customer wrote nothing new); a split from another product (its `ticket-opened` names the original's product) runs «ticket creado por
 * una división desde otro producto» instead of «ticket creado». A split within one product stays «ticket creado».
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
  'ticketing.ticket-moved-to-product': AutomationEvent.TICKET_CREATED_BY_MOVE,
  // ADR-0118 §13 (Q6): «Campos modificados». Recorded only when a value entered, changed or left, so an edit that changes nothing runs nothing.
  'ticketing.ticket-custom-fields-changed': AutomationEvent.CUSTOM_FIELDS_CHANGED,
};

/** The new ticket an event is about: the moved-to ticket of a move, the `ticketId` of any other. */
const ticketIdOf = (event: EventEnvelope): unknown => (event.type === 'ticketing.ticket-moved-to-product' ? event.payload['toTicketId'] : event.payload['ticketId']);

/** The trigger of a `ticket-opened`: none for a moved ticket (its move triggers), the split from another product's for one, else «ticket creado». */
function openedTriggerOf(payload: Readonly<Record<string, unknown>>, productId: string): AutomationEvent | undefined {
  if (payload['originKind'] === 'MOVE') return undefined;
  const from = payload['originProductId'];
  const fromOther = payload['originKind'] === 'SPLIT' && typeof from === 'string' && canonicalUuid(from) !== canonicalUuid(productId);
  return fromOther ? AutomationEvent.TICKET_CREATED_BY_SPLIT_TO_PRODUCT : AutomationEvent.TICKET_CREATED;
}

/**
 * Runs the rules by event of a ticket's product on each of those events (ADR-0085 §4), inside the inbox of its consumer: a redelivered event runs nothing
 * again, and the whole pass (the changes, the notes, the runs, the tally) commits with the inbox row. A conflicting write throws and the event is handled
 * again on the ticket as it is then. Never on an event an automation caused (`isCausedByAutomation`): what a rule does triggers no rule. Nor on one a pass of
 * tickets to the current workflow caused (ADR-0142 §6, `isCausedByWorkflowMigration`): hundreds of moved tickets must not send hundreds of notices. The rules by
 * time keep following those changes (`AutomationTimeRulesRearmHandler`, which filters nothing).
 */
export class AutomationEventRulesHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-event-rules';
  readonly eventTypes = Object.keys(TRIGGERS);

  constructor(private readonly rules: Pick<RunEventRules, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    const mapped = TRIGGERS[event.type];
    if (mapped === undefined || isCausedByAutomation(event) || isCausedByWorkflowMigration(event)) return;
    if (event.productId === null) return; // a ticket in triage has no product, so no rules
    const trigger = event.type === 'ticketing.ticket-opened' ? openedTriggerOf(event.payload, event.productId) : mapped;
    if (trigger === undefined) return;
    const subject = ticketIdOf(event);
    const ticketId = typeof subject === 'string' ? canonicalUuid(subject) : undefined;
    if (ticketId === undefined) throw new PermanentHandlerError(`The payload of ${event.type} has no ticket`, 'INVALID_PAYLOAD'); // its contract has one
    await this.rules.execute({ tenantId: event.tenantId, event: trigger, ticketId, productId: event.productId, triggerEventId: event.id });
  }
}
