import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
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
  /** An escalation was opened, or redirected, to a team (`escalations.escalation-opened` / `-redirected`). The caller reads the active members of the TARGET team. */
  | { readonly kind: 'ESCALATION_OPENED'; readonly ticket: NotifiedTicket; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary };

/**
 * Who should be notified of what (SP-17), one rule for every channel: the panel's bell uses it now and a Slack notifier (SP-18/19) must reuse it rather than decide
 * again. Pure: it answers agent ids, each once, and never looks anything up.
 *
 * - A ticket assigned to an agent: that agent, unless they took it themselves.
 * - A public customer message: the agent the ticket is assigned to, if any.
 * - An escalation opened (or redirected) to a team: every active member of that team, except whoever did it.
 *
 * Whether a recipient may see the ticket is not decided here: it is asked when the notice is shown, so a notice of a ticket they lose access to hides itself.
 */
export class NotificationPolicy {
  recipientsOf(fact: NotificationFact): readonly string[] {
    switch (fact.kind) {
      case 'TICKET_ASSIGNED':
        return fact.by.type === 'AGENT' && fact.by.id === fact.assigneeId ? [] : [fact.assigneeId];
      case 'CUSTOMER_MESSAGE':
        return fact.ticket.assigneeId === null ? [] : [fact.ticket.assigneeId];
      case 'ESCALATION_OPENED':
        return [...new Set(fact.activeTeamMemberIds)].filter((id) => !(fact.by.type === 'AGENT' && fact.by.id === id));
    }
  }
}
