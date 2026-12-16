import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { NotificationSlaClock } from '../domain/agent-notification.js';
import type { NotifiedTicket } from './ports/notified-ticket.directory.js';

/**
 * Something that happened that some agents should hear about. Built by whoever reacts to the event (the panel's handler now, a Slack notifier later), with what
 * the policy needs and nothing more.
 */
export type NotificationFact =
  /** A ticket was put on an agent (`ticketing.ticket-assigned`); `by` is the actor of the event. */
  | { readonly kind: 'TICKET_ASSIGNED'; readonly ticket: NotifiedTicket; readonly assigneeId: string; readonly by: ActorSummary }
  /** The customer wrote on the ticket (`ticketing.customer-message-added`, PUBLIC only). */
  | { readonly kind: 'CUSTOMER_MESSAGE'; readonly ticket: NotifiedTicket }
  /** ADR-0118 §10: the customer edited the custom fields of the ticket (`ticketing.ticket-custom-fields-changed` with a CONTACT actor). Never the values. */
  | { readonly kind: 'CUSTOMER_FIELDS_CHANGED'; readonly ticket: NotifiedTicket }
  /** An escalation was opened, or redirected, to a team (`escalations.escalation-opened` / `-redirected`). The caller reads the active members of the TARGET team. */
  | { readonly kind: 'ESCALATION_OPENED'; readonly ticket: NotifiedTicket; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary }
  /** ADR-0071 §5: an escalation of the ticket was assigned to `assigneeId` (`escalations.escalation-assigned`); `by` is who assigned it. */
  | { readonly kind: 'ESCALATION_ASSIGNED'; readonly ticket: NotifiedTicket; readonly assigneeId: string; readonly by: ActorSummary }
  /** ADR-0071 §5: an escalation of the ticket was reassigned away from `previousAgentId`; `by` is who reassigned it. */
  | { readonly kind: 'ESCALATION_UNASSIGNED'; readonly ticket: NotifiedTicket; readonly previousAgentId: string; readonly by: ActorSummary }
  /** ADR-0071 §9: a person released an escalation of the ticket; the caller reads the ACTIVE members of the team of its current leg. */
  | { readonly kind: 'ESCALATION_RELEASED'; readonly ticket: NotifiedTicket; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary }
  /** A step of an escalation of the ticket the help desk must hear of (ADR-0056 §2): information requested, resolved, returned. `by` is the actor of the event. */
  | { readonly kind: EscalationStepKind; readonly ticket: NotifiedTicket; readonly by: ActorSummary }
  /**
   * A customer clock of the ticket is at risk or breached (`ticketing.sla-at-risk` / `-breached`, ADR-0058 §5). The caller reads the SUPERVISORs and above of
   * the help desk that owns the ticket when nobody has it (empty otherwise: they are not asked).
   */
  | { readonly kind: SlaNoticeKind; readonly ticket: NotifiedTicket; readonly clock: NotificationSlaClock; readonly supervisorIds: readonly string[] }
  /**
   * A level target of an escalation of the ticket is at risk or breached (ADR-0058 §6): the system's, nobody did it. `takerId` is who took its current leg; the
   * caller reads the SUPERVISORs and above of the team of that leg while nobody took it (empty otherwise), with the same lookup as the customer clocks.
   */
  | { readonly kind: EscalationSlaKind; readonly ticket: NotifiedTicket; readonly clock: NotificationSlaClock; readonly takerId: string | null; readonly supervisorIds: readonly string[] }
  /**
   * A reply that was sent bounced (`ticketing.reply-bounced`, ADR-0061 §7): the system's, nobody did it. `authorId` wrote the reply; the caller reads the SUPERVISORs and
   * above of the help desk that owns the ticket when nobody has it (empty otherwise), with the same lookup as the SLA notices.
   */
  | { readonly kind: 'REPLY_BOUNCED'; readonly ticket: NotifiedTicket; readonly authorId: string; readonly supervisorIds: readonly string[] }
  /** ADR-0085 §3: the agents a rule of the product names, resolved when it ran (the assignee, a team's active members, some agents). */
  | { readonly kind: 'AUTOMATION_NOTICE'; readonly ticket: NotifiedTicket; readonly recipientIds: readonly string[] }
  /** ADR-0086 §7: a low rating on a survey attributed to the assignee at send time. */
  | { readonly kind: 'SATISFACTION_LOW_RATING'; readonly ticket: NotifiedTicket; readonly assigneeId: string }
  /**
   * ADR-0110 §3, §5: an internal request of the ticket (the ORIGIN ticket) was resolved, or its product replied. `openedBy` opened the request; `by` is the actor of
   * the event (the author of a reply).
   */
  | { readonly kind: InternalRequestNoticeKind; readonly ticket: NotifiedTicket; readonly openedBy: string; readonly by: ActorSummary }
  /**
   * ADR-0154 §2: the origin ticket of an internal request ended, the first time. `ticket` is the DEPENDENT ticket; the caller reads the ACTIVE members of its owner
   * team (empty when it has an assignee: they are not asked); `by` is who ended the origin ticket, not the system that tells of it.
   */
  | { readonly kind: 'INTERNAL_REQUEST_ORIGIN_ENDED'; readonly ticket: NotifiedTicket; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary };

/** The SLA notices (ADR-0058 §5). */
export type SlaNoticeKind = 'SLA_AT_RISK' | 'SLA_BREACHED';
/** ADR-0058 §6: the notices of the level targets of an escalation. */
export type EscalationSlaKind = 'ESCALATION_SLA_AT_RISK' | 'ESCALATION_SLA_BREACHED';

/** ADR-0110 §3, §5: the notices of an internal request, told to its interlocutor. */
export type InternalRequestNoticeKind = 'INTERNAL_REQUEST_RESOLVED' | 'INTERNAL_REQUEST_REPLIED';

/** The escalation steps told to the agent the ticket is assigned to (ADR-0056 §2). */
export type EscalationStepKind = 'ESCALATION_INFORMATION_REQUESTED' | 'ESCALATION_RESOLVED' | 'ESCALATION_RETURNED';

const isActor = (by: ActorSummary, agentId: string): boolean => by.type === 'AGENT' && by.id === agentId;

/**
 * Who should be notified of what (SP-17), one rule for every channel: the panel's bell uses it now and a Slack notifier (SP-18/19) must reuse it rather than decide
 * again. Pure: it answers agent ids, each once, and never looks anything up.
 *
 * - A ticket assigned to an agent: that agent, unless they took it themselves.
 * - A public customer message, or the customer's edit of the ticket's custom fields (ADR-0118 §10): the agent the ticket is assigned to, if any.
 * - An escalation opened (or redirected) to a team: every active member of that team, except whoever did it.
 * - An escalation of the ticket asks for information, is resolved or is returned: the agent the ticket is assigned to, if any, unless they did it (ADR-0056 §2).
 * - An escalation assigned to an agent: that agent, unless they assigned it to themselves; reassigned away from one: that one, unless they passed it on
 *   (ADR-0071 §5). Released by a person: every active member of its team, except whoever released it (ADR-0071 §9).
 * - A customer clock of the ticket is at risk or breached: the agent the ticket is assigned to or, when nobody has it, the SUPERVISORs and above of its help
 *   desk (ADR-0058 §5, ADR-0025).
 * - A level target of an escalation is at risk or breached: who took its current leg or, while nobody did, the SUPERVISORs and above of its team (ADR-0058 §6).
 * - A reply bounced: its author and the agent the ticket is assigned to or, when nobody has it, the SUPERVISORs and above of its help desk, each once (ADR-0061 §7).
 *   The author is told even when they are the assignee: a bounce is the system's, never theirs.
 *
 * - A rule of the product tells agents (ADR-0085 §3): the ones it names, each once.
 * - An internal request of the ticket was resolved or replied (ADR-0110 §3, §5): its interlocutor, the agent the ticket is assigned to now or, when nobody has it,
 *   who opened the request, unless they did it.
 *
 * - The origin ticket of an internal request ended (ADR-0154 §2): the agent the dependent ticket is assigned to or, when nobody has it, every active member of its
 *   owner team; never who ended the origin ticket.
 *
 * Whether a recipient may see the ticket is not decided here: it is asked when the notice is shown, so a notice of a ticket they lose access to hides itself.
 */
export class NotificationPolicy {
  recipientsOf(fact: NotificationFact): readonly string[] {
    switch (fact.kind) {
      case 'TICKET_ASSIGNED':
        return isActor(fact.by, fact.assigneeId) ? [] : [fact.assigneeId];
      case 'CUSTOMER_MESSAGE':
      case 'CUSTOMER_FIELDS_CHANGED':
        return fact.ticket.assigneeId === null ? [] : [fact.ticket.assigneeId];
      case 'ESCALATION_OPENED':
      case 'ESCALATION_RELEASED':
        return [...new Set(fact.activeTeamMemberIds)].filter((id) => !isActor(fact.by, id));
      case 'ESCALATION_ASSIGNED':
        return isActor(fact.by, fact.assigneeId) ? [] : [fact.assigneeId];
      case 'ESCALATION_UNASSIGNED':
        return isActor(fact.by, fact.previousAgentId) ? [] : [fact.previousAgentId];
      case 'ESCALATION_INFORMATION_REQUESTED':
      case 'ESCALATION_RESOLVED':
      case 'ESCALATION_RETURNED': {
        const { assigneeId } = fact.ticket;
        return assigneeId === null || isActor(fact.by, assigneeId) ? [] : [assigneeId];
      }
      case 'SLA_AT_RISK':
      case 'SLA_BREACHED':
        return fact.ticket.assigneeId === null ? [...new Set(fact.supervisorIds)] : [fact.ticket.assigneeId];
      case 'ESCALATION_SLA_AT_RISK':
      case 'ESCALATION_SLA_BREACHED':
        return fact.takerId === null ? [...new Set(fact.supervisorIds)] : [fact.takerId];
      case 'REPLY_BOUNCED':
        return [...new Set([fact.authorId, ...(fact.ticket.assigneeId === null ? fact.supervisorIds : [fact.ticket.assigneeId])])];
      case 'AUTOMATION_NOTICE':
        return [...new Set(fact.recipientIds)];
      case 'SATISFACTION_LOW_RATING':
        return [fact.assigneeId];
      case 'INTERNAL_REQUEST_RESOLVED':
      case 'INTERNAL_REQUEST_REPLIED': {
        const interlocutor = fact.ticket.assigneeId ?? fact.openedBy;
        return isActor(fact.by, interlocutor) ? [] : [interlocutor];
      }
      case 'INTERNAL_REQUEST_ORIGIN_ENDED': {
        const { assigneeId } = fact.ticket;
        return [...new Set(assigneeId === null ? fact.activeTeamMemberIds : [assigneeId])].filter((id) => !isActor(fact.by, id));
      }
    }
  }
}
