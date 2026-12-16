import { createHash } from 'node:crypto';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isCausedByWorkflowMigration } from '../../../shared/kernel/workflow-migration.js';
import { isCausedByAutomation } from '../../application/automation-rule-executor.js';
import type { RunEventRules } from '../../application/run-event-rules.js';
import { AutomationEvent, OriginTicketState } from '../../domain/automation-rule.js';

/**
 * ADR-0085 §1: the ticket's events each trigger of a rule by event stands for. A change of status is any of them, between two statuses of one category too,
 * and the customer's reopening (clarification of 2026-10-24). «Una derivación se creó» is the opening of the ticket's escalation window, once per window. An
 * imported ticket records `ticket-imported`, never `ticket-opened`, so no rule of a new ticket runs on it (ADR-0078 §2).
 *
 * ADR-0095 sections 6 and 10: a ticket a move opened runs «ticket creado por un movimiento» on its `ticket-moved-to-product` and no «ticket creado» on its
 * `ticket-opened` (the customer wrote nothing new); a split from another product (its `ticket-opened` names the original's product) runs «ticket creado por
 * una división desde otro producto» instead of «ticket creado». A split within one product stays «ticket creado».
 *
 * ADR-0149 §1: «Se deriva a un equipo» runs on the events of an escalation by which a ticket reaches a team (`ESCALATION_ARRIVALS`), once for each of its
 * tickets and with that team, however many escalations the ticket already has open.
 *
 * ADR-0151 §1: «Se abre una solicitud interna» runs on `ticketing.internal-request-opened`, in the product of the origin ticket (the event's own), on the origin
 * ticket and with the product the request went to. One event names one ticket, so its id is the trigger id.
 *
 * ADR-0154 §3: «Termina el ticket de origen» runs on `ticketing.origin-ticket-ended`, in the product of the DEPENDENT ticket and on it, with the state the origin ended
 * in; it is the one event that runs even when an automation caused it (an automation may end the origin ticket).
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
  'ticketing.internal-request-opened': AutomationEvent.INTERNAL_REQUEST_OPENED,
  'ticketing.origin-ticket-ended': AutomationEvent.ORIGIN_TICKET_ENDED,
  'escalations.escalation-opened': AutomationEvent.ESCALATED_TO_TEAM,
  'escalations.escalation-redirected': AutomationEvent.ESCALATED_TO_TEAM,
  'escalations.ticket-linked': AutomationEvent.ESCALATED_TO_TEAM,
};

/** ADR-0149 §1: an escalation opened with the ticket, one redirected to another team, the ticket linked to an open one. Never taking, resolving or a note. */
const ESCALATION_ARRIVALS: ReadonlySet<string> = new Set(['escalations.escalation-opened', 'escalations.escalation-redirected', 'escalations.ticket-linked']);

const isOriginState = (value: unknown): value is OriginTicketState => Object.values<unknown>(OriginTicketState).includes(value);

const idOf = (value: unknown): string | undefined => (typeof value === 'string' ? canonicalUuid(value) : undefined);

/**
 * The trigger id of one ticket of an event that names several (ADR-0149 §1). A rule keys its run, its notes and its notices on the trigger id, so the tickets
 * of one event must not share it: this one is the same on every delivery of the event, keeps the instant of the event (its UUIDv7 prefix, which orders the
 * notes of the rule) and then a hash of the event and the ticket (version 8, RFC 9562).
 */
export function ticketTriggerIdOf(eventId: string, ticketId: string): string {
  const hash = createHash('sha256').update(`automation-trigger:${eventId.toLowerCase()}:${ticketId.toLowerCase()}`).digest();
  const bytes = Buffer.alloc(16);
  Buffer.from(eventId.replaceAll('-', '').slice(0, 12), 'hex').copy(bytes, 0); // 48 bits: the instant of the event
  hash.copy(bytes, 6, 0, 10);
  bytes[6] = 0x80 | ((bytes[6] ?? 0) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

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
    // ADR-0154 §3: the end of an origin ticket is the one exception to «sin encadenar» (ADR-0085 §4): its rules run even when an automation changed the origin.
    const exempt = event.type === 'ticketing.origin-ticket-ended';
    if (mapped === undefined || (isCausedByAutomation(event) && !exempt) || isCausedByWorkflowMigration(event)) return;
    if (exempt) return this.originTicketEnded(event); // the product is the dependent ticket's, from the payload
    if (event.productId === null) return; // a ticket in triage has no product, so no rules
    if (ESCALATION_ARRIVALS.has(event.type)) return this.escalatedToTeam(event, event.productId);
    if (event.type === 'ticketing.internal-request-opened') return this.internalRequestOpened(event);
    const trigger = event.type === 'ticketing.ticket-opened' ? openedTriggerOf(event.payload, event.productId) : mapped;
    if (trigger === undefined) return;
    const subject = ticketIdOf(event);
    const ticketId = typeof subject === 'string' ? canonicalUuid(subject) : undefined;
    if (ticketId === undefined) throw new PermanentHandlerError(`The payload of ${event.type} has no ticket`, 'INVALID_PAYLOAD'); // its contract has one
    await this.rules.execute({ tenantId: event.tenantId, event: trigger, ticketId, productId: event.productId, triggerEventId: event.id });
  }

  /** ADR-0149 §1: the rules of «Se deriva a un equipo» for each ticket that reached the team, all in this event's inbox. */
  private async escalatedToTeam(event: EventEnvelope, productId: string): Promise<void> {
    const { payload } = event;
    const subjects: unknown = event.type === 'escalations.ticket-linked' ? [payload['ticketId']] : payload['ticketIds'];
    const ticketIds = Array.isArray(subjects) ? subjects.map(idOf) : [];
    const escalationTeamId = idOf(payload['teamId']);
    if (escalationTeamId === undefined || ticketIds.length === 0 || ticketIds.includes(undefined)) {
      throw new PermanentHandlerError(`The payload of ${event.type} has no team or no tickets`, 'INVALID_PAYLOAD'); // its contract has both
    }
    for (const ticketId of new Set(ticketIds as string[])) {
      const triggerEventId = ticketTriggerIdOf(event.id, ticketId);
      await this.rules.execute({ tenantId: event.tenantId, event: AutomationEvent.ESCALATED_TO_TEAM, ticketId, productId, triggerEventId, escalationTeamId });
    }
  }

  /**
   * ADR-0151 §1: the rules of «Se abre una solicitud interna» for the origin ticket, with the product the request went to.
   * A dependency spans two products, so the rules are those of the payload's origin product, never whatever product the envelope names.
   */
  private async internalRequestOpened(event: EventEnvelope): Promise<void> {
    const ticketId = idOf(event.payload['originTicketId']);
    const productId = idOf(event.payload['originProductId']);
    const internalRequestProductId = idOf(event.payload['dependentProductId']);
    if (ticketId === undefined || productId === undefined || internalRequestProductId === undefined) {
      throw new PermanentHandlerError(`The payload of ${event.type} has no origin ticket, no origin product or no product it went to`, 'INVALID_PAYLOAD'); // its contract has all three
    }
    await this.rules.execute({ tenantId: event.tenantId, event: AutomationEvent.INTERNAL_REQUEST_OPENED, ticketId, productId, triggerEventId: event.id, internalRequestProductId });
  }

  /**
   * ADR-0154 §3: the rules of «Termina el ticket de origen» for the dependent ticket, in ITS product (the envelope names the origin's), with the state the origin
   * ended in. One event names one dependent ticket, so its id is the trigger id.
   */
  private async originTicketEnded(event: EventEnvelope): Promise<void> {
    const ticketId = idOf(event.payload['dependentTicketId']);
    const productId = idOf(event.payload['dependentProductId']);
    const { state } = event.payload;
    if (ticketId === undefined || productId === undefined || !isOriginState(state)) {
      throw new PermanentHandlerError(`The payload of ${event.type} has no dependent ticket, no dependent product or no state`, 'INVALID_PAYLOAD'); // its contract has all three
    }
    await this.rules.execute({ tenantId: event.tenantId, event: AutomationEvent.ORIGIN_TICKET_ENDED, ticketId, productId, triggerEventId: event.id, originState: state });
  }
}
