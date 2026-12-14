import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { AutomationTicketFacts } from '../../domain/automation-conditions.js';
import type { AutomationEvent, AutomationPriority, AutomationStatusFilter } from '../../domain/automation-rule.js';
import type { AutomationActionOutcome } from '../../domain/automation-rule-run.js';

/** ADR-0085 §5: the actor of a rule, which identifies it and reaches no further than its product. */
export type AutomationActor = Extract<ActorRef, { type: 'AUTOMATION' }>;

/** A change a rule makes to a ticket (ADR-0085 §3), as the values the rule holds: each through the same use case as the change by hand. */
export type AutomationTicketChange =
  | { readonly type: 'SET_ASSIGNEE'; readonly agentId: string | null }
  | { readonly type: 'SET_PRIORITY'; readonly priority: AutomationPriority }
  | { readonly type: 'SET_TOPIC'; readonly topicId: string }
  | { readonly type: 'SET_STATUS_CATEGORY'; readonly category: StatusCategory }
  /** ADR-0144 §2: to one status of the product, along an edge of the ticket's own workflow version; unchanged when it is already there. */
  | { readonly type: 'SET_STATUS'; readonly statusId: string }
  /** ADR-0091 §5: one tag of the rule's product added to or removed from the ticket, only while it is an active tag of the catalog. */
  | { readonly type: 'ADD_TICKET_TAG'; readonly tagId: string }
  | { readonly type: 'REMOVE_TICKET_TAG'; readonly tagId: string }
  /**
   * ADR-0085 §3: an internal note authored by the rule: its own text as written, or the text of a PRODUCT quick reply, whose fields (ADR-0080 §4) ticketing
   * fills with the ticket's values and `authorName` (the rule's name) for `{{agent.displayName}}`. A quick reply in a rule is only ever a note (golden rule 1): a
   * markdown note (ADR-0087 §6), its own text a plain one.
   */
  | {
      readonly type: 'ADD_INTERNAL_NOTE';
      /** The event the rule ran on and the action's place in the rule: one note per both, whatever handles the event again. */
      readonly triggerEventId: string;
      readonly actionIndex: number;
      readonly note: { readonly kind: 'TEXT'; readonly text: string } | { readonly kind: 'QUICK_REPLY'; readonly template: string; readonly authorName: string };
    };

export interface AutomationCustomerNoticeCommand {
  readonly actor: AutomationActor;
  readonly ticketId: string;
  /** The event the rule ran on: with the rule, the key of one notice per run. */
  readonly triggerEventId: string;
  /**
   * The trigger the rule ran on, `null` for a rule by time. On «escalation created» the notice stands for the ADR-0053 escalation notice (ADR-0085 §9) and
   * waits its grace time before it runs.
   */
  readonly event: AutomationEvent | null;
}

export interface AutomationTicketChangeCommand {
  readonly actor: AutomationActor;
  readonly ticketId: string;
  readonly change: AutomationTicketChange;
  /** The chain of the automation (`automationCorrelationOf`): every event the change records carries it, so no event rule runs on them (§4). */
  readonly correlationId: string;
}

/** The tickets a rule by time looks at (ADR-0085 §1): of the product, in the status the rule names (any when `null`), entered before `enteredBefore`. */
export interface AutomationTimeQuery {
  readonly productId: string;
  readonly enteredBefore: Date;
  readonly status: AutomationStatusFilter | null;
}

/** A ticket of that walk and when it entered its current status: also the cursor of the next page. */
export interface AutomationTimeCandidate {
  readonly ticketId: string;
  readonly statusEnteredAt: Date;
}

/**
 * What the automations context asks of ticketing (ADR-0085 §2, §3), which implements it over its own use cases: the facts a rule's conditions read, and the
 * changes a rule makes, each authorized by the use case with the rule's actor (golden rule 9). A refusal is an outcome with its code, never a fault; a
 * conflicting write throws, so the whole event is handled again.
 */
export interface AutomationTicketGateway {
  /** The ticket when it is a ticket of a product (not in triage nor discarded); `None` otherwise. */
  factsOf(ticketId: string): Promise<Option<AutomationTicketFacts>>;
  /**
   * ADR-0085 §1, §4: a page of the tickets of the product in its work (not in triage, not discarded, not CLOSED) that entered their current status before the
   * query's instant, in the status it names, oldest entry first and then by id, `limit` of them after `after`.
   */
  ticketsInStatusBefore(query: AutomationTimeQuery, limit: number, after?: AutomationTimeCandidate): Promise<readonly AutomationTimeCandidate[]>;
  change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome>;
  /**
   * ADR-0085 §3, §6 (golden rule 1): the rule's notice to the customer, ALWAYS a system notice: scheduled through the system notice task, which reads the
   * rule's template when it runs and sends it through the system notice port with the allowed fields only. Never `ReplyToCustomer`. `DONE` once scheduled.
   */
  noticeCustomer(command: AutomationCustomerNoticeCommand): Promise<AutomationActionOutcome>;
}
