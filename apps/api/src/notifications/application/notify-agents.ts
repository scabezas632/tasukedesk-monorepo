import type { ActorRef, ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentNotification } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import { NotificationsNotAllowedError } from '../domain/notification.errors.js';
import type { EscalationStepKind, NotificationFact, NotificationPolicy } from './notification.policy.js';
import type { NotifiedTicket, NotifiedTicketDirectory } from './ports/notified-ticket.directory.js';

/** The event that may deserve notices, as its handler reads it: ids and facts only. */
export type NotificationTrigger =
  | { readonly kind: 'TICKET_ASSIGNED'; readonly ticketId: string; readonly assigneeId: string; readonly by: ActorSummary }
  | { readonly kind: 'CUSTOMER_MESSAGE'; readonly ticketId: string }
  /**
   * An escalation was opened, or redirected, to a team (ADR-0055): the escalations context's handler calls this use case with the ACTIVE members of the target
   * team (it reads them; this context does not know teams) and the actor of the event.
   */
  | { readonly kind: 'ESCALATION_OPENED'; readonly ticketId: string; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary }
  /** A step of an escalation of the ticket that its assignee hears of (ADR-0056 §2); the ticket says who that is. */
  | { readonly kind: EscalationStepKind; readonly ticketId: string; readonly by: ActorSummary };

export interface NotifyAgentsCommand {
  /** The system, in the tenant of the event. */
  readonly actor: ActorRef;
  /** The id of the event: the dedupe key of the notices it makes. */
  readonly sourceEventId: string;
  readonly trigger: NotificationTrigger;
}

export type NotifyAgentsError = NotificationsNotAllowedError;

export interface NotifyAgentsDeps {
  readonly notifications: AgentNotificationRepository;
  readonly tickets: NotifiedTicketDirectory;
  readonly policy: NotificationPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

function factOf(trigger: NotificationTrigger, ticket: NotifiedTicket): NotificationFact {
  switch (trigger.kind) {
    case 'TICKET_ASSIGNED':
      return { kind: 'TICKET_ASSIGNED', ticket, assigneeId: trigger.assigneeId, by: trigger.by };
    case 'CUSTOMER_MESSAGE':
      return { kind: 'CUSTOMER_MESSAGE', ticket };
    case 'ESCALATION_OPENED':
      return { kind: 'ESCALATION_OPENED', ticket, activeTeamMemberIds: trigger.activeTeamMemberIds, by: trigger.by };
    case 'ESCALATION_INFORMATION_REQUESTED':
    case 'ESCALATION_RESOLVED':
    case 'ESCALATION_RETURNED':
      return { kind: trigger.kind, ticket, by: trigger.by };
  }
}

/**
 * Records the personal notices an event deserves (SP-17): the policy says who, this stores one unread notice per recipient. Idempotent per recipient and event, so a
 * redelivered event changes nothing. A ticket in triage gets none: it has no product, and nobody could open it from the bell (its own queue shows it).
 */
export class NotifyAgents {
  constructor(private readonly deps: NotifyAgentsDeps) {}

  async execute(command: NotifyAgentsCommand): Promise<Result<{ readonly recipients: number }, NotifyAgentsError>> {
    if (command.actor.type !== 'SYSTEM') return Err(new NotificationsNotAllowedError());
    const found = await this.deps.tickets.find(command.trigger.ticketId);
    if (found.isNone()) return Ok({ recipients: 0 });
    const ticket = found.unwrap();
    const { productId } = ticket;
    if (productId === null) return Ok({ recipients: 0 });
    const recipients = this.deps.policy.recipientsOf(factOf(command.trigger, ticket));
    const now = this.deps.clock.now();
    for (const recipientId of recipients) {
      const notice = AgentNotification.create(
        { id: this.deps.ids.next(), recipientId, kind: command.trigger.kind, ticketId: ticket.id, ticketNumber: ticket.number, productId, sourceEventId: command.sourceEventId },
        now,
      );
      await this.deps.notifications.add(notice);
    }
    return Ok({ recipients: recipients.length });
  }
}
