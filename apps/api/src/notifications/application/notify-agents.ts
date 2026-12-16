import type { SatisfactionScale } from '../../shared/kernel/satisfaction-scale.js';
import type { ActorRef, ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentNotification } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import { NotificationsNotAllowedError } from '../domain/notification.errors.js';
import type { NoticeAnnouncing } from './record-notice.js';
import { storeNotice } from './record-notice.js';
import type { AutomationNoticeFacts, NotificationBounceCode, NotificationSlaClock, OriginEndedNoticeFacts, OriginEndedNoticeState } from '../domain/agent-notification.js';
import type { EscalationSlaKind, EscalationStepKind, InternalRequestNoticeKind, NotificationFact, NotificationPolicy, SlaNoticeKind } from './notification.policy.js';
import type { HelpDeskSupervisorDirectory } from './ports/help-desk-supervisor.directory.js';
import type { TeamMemberDirectory } from './ports/team-member.directory.js';
import type { NotifiedTicket, NotifiedTicketDirectory } from './ports/notified-ticket.directory.js';

/** The event that may deserve notices, as its handler reads it: ids and facts only. */
export type NotificationTrigger =
  | { readonly kind: 'TICKET_ASSIGNED'; readonly ticketId: string; readonly assigneeId: string; readonly by: ActorSummary }
  | { readonly kind: 'CUSTOMER_MESSAGE'; readonly ticketId: string }
  /** ADR-0118 §10: the customer edited the custom fields of the ticket. The trigger names the ticket only: never a field's value. */
  | { readonly kind: 'CUSTOMER_FIELDS_CHANGED'; readonly ticketId: string }
  /**
   * An escalation was opened, or redirected, to a team (ADR-0055): the escalations context's handler calls this use case with the ACTIVE members of the target
   * team (it reads them; this context does not know teams) and the actor of the event.
   */
  | { readonly kind: 'ESCALATION_OPENED'; readonly ticketId: string; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary }
  /** ADR-0071 §5: an escalation of the ticket was assigned to `assigneeId`, or reassigned away from `previousAgentId`, by `by`. */
  | { readonly kind: 'ESCALATION_ASSIGNED'; readonly ticketId: string; readonly assigneeId: string; readonly by: ActorSummary }
  | { readonly kind: 'ESCALATION_UNASSIGNED'; readonly ticketId: string; readonly previousAgentId: string; readonly by: ActorSummary }
  /** ADR-0071 §9: a person released an escalation of the ticket: the handler reads the ACTIVE members of the team of its current leg. */
  | { readonly kind: 'ESCALATION_RELEASED'; readonly ticketId: string; readonly activeTeamMemberIds: readonly string[]; readonly by: ActorSummary }
  /** A step of an escalation of the ticket that its assignee hears of (ADR-0056 §2); the ticket says who that is. */
  | { readonly kind: EscalationStepKind; readonly ticketId: string; readonly by: ActorSummary }
  /** A customer clock of the ticket is at risk or breached (ADR-0058 §5). */
  | { readonly kind: SlaNoticeKind; readonly ticketId: string; readonly clock: NotificationSlaClock }
  /**
   * A level target of an escalation of the ticket is at risk or breached (ADR-0058 §6): `clock` is `TAKE` or `RESOLVE`, `takerId` who took the current leg and
   * `teamId` its team, whose SUPERVISORs and above are read here while nobody took it. `dueAt` is when that clock is (or was) due: the notice keeps it, because
   * it does not know its escalation, so the Slack direct message can say it (ADR-0140 §4).
   */
  | { readonly kind: EscalationSlaKind; readonly ticketId: string; readonly clock: NotificationSlaClock; readonly takerId: string | null; readonly teamId: string; readonly dueAt: Date }
  /** A reply of the ticket that was sent bounced (ADR-0061 §7): `authorId` wrote it, `bounceCode` says why. */
  | { readonly kind: 'REPLY_BOUNCED'; readonly ticketId: string; readonly authorId: string; readonly bounceCode: NotificationBounceCode }
  /** ADR-0085 §3: a rule of the ticket's product tells these agents (resolved by its adapter), with what its admin wrote. Only that rule's actor sends it. */
  | { readonly kind: 'AUTOMATION_NOTICE'; readonly ticketId: string; readonly recipientIds: readonly string[]; readonly automation: AutomationNoticeFacts }
  /** ADR-0086 §7: a low satisfaction rating; `assigneeId` is who was assigned when the survey was sent. */
  | { readonly kind: 'SATISFACTION_LOW_RATING'; readonly ticketId: string; readonly assigneeId: string; readonly rating: number; readonly scale: SatisfactionScale }
  /**
   * ADR-0110 §3, §5: an internal request of `ticketId` (the ORIGIN ticket) was resolved, or its product replied. The ticketing handler reads who opened it; the
   * interlocutor is the origin ticket's assignee when the event is handled.
   */
  | { readonly kind: InternalRequestNoticeKind; readonly ticketId: string; readonly openedBy: string; readonly by: ActorSummary }
  /**
   * ADR-0154 §2: the origin ticket `originTicketId` of an internal request ended in `state`, the first time; `ticketId` is the DEPENDENT ticket, the one the recipients
   * read. `by` is who ended the origin ticket (never told). The notice keeps the origin's number and product, read here: never its subject or its messages.
   */
  | { readonly kind: 'INTERNAL_REQUEST_ORIGIN_ENDED'; readonly ticketId: string; readonly originTicketId: string; readonly state: OriginEndedNoticeState; readonly by: ActorSummary };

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
  /** Who supervises the help desk of a ticket nobody has (ADR-0058 §5). Without it, an SLA notice of such a ticket reaches nobody. */
  readonly supervisors?: HelpDeskSupervisorDirectory;
  /** ADR-0154 §2: the active members of the owner team of a dependent ticket nobody has. Without it, such a notice reaches nobody. */
  readonly teamMembers?: TeamMemberDirectory;
  /**
   * ADR-0140 §3: what announces every new notice (`notifications.agent-notified`). The module always wires it; only a test that does not read the events leaves it out.
   */
  readonly announcing?: NoticeAnnouncing;
}

function factOf(trigger: NotificationTrigger, ticket: NotifiedTicket, supervisorIds: readonly string[], activeTeamMemberIds: readonly string[]): NotificationFact {
  switch (trigger.kind) {
    case 'TICKET_ASSIGNED':
      return { kind: 'TICKET_ASSIGNED', ticket, assigneeId: trigger.assigneeId, by: trigger.by };
    case 'CUSTOMER_MESSAGE':
    case 'CUSTOMER_FIELDS_CHANGED':
      return { kind: trigger.kind, ticket };
    case 'ESCALATION_OPENED':
    case 'ESCALATION_RELEASED':
      return { kind: trigger.kind, ticket, activeTeamMemberIds: trigger.activeTeamMemberIds, by: trigger.by };
    case 'ESCALATION_ASSIGNED':
      return { kind: 'ESCALATION_ASSIGNED', ticket, assigneeId: trigger.assigneeId, by: trigger.by };
    case 'ESCALATION_UNASSIGNED':
      return { kind: 'ESCALATION_UNASSIGNED', ticket, previousAgentId: trigger.previousAgentId, by: trigger.by };
    case 'ESCALATION_INFORMATION_REQUESTED':
    case 'ESCALATION_RESOLVED':
    case 'ESCALATION_RETURNED':
      return { kind: trigger.kind, ticket, by: trigger.by };
    case 'SLA_AT_RISK':
    case 'SLA_BREACHED':
      return { kind: trigger.kind, ticket, clock: trigger.clock, supervisorIds };
    case 'ESCALATION_SLA_AT_RISK':
    case 'ESCALATION_SLA_BREACHED':
      return { kind: trigger.kind, ticket, clock: trigger.clock, takerId: trigger.takerId, supervisorIds };
    case 'REPLY_BOUNCED':
      return { kind: 'REPLY_BOUNCED', ticket, authorId: trigger.authorId, supervisorIds };
    case 'AUTOMATION_NOTICE':
      return { kind: 'AUTOMATION_NOTICE', ticket, recipientIds: trigger.recipientIds };
    case 'SATISFACTION_LOW_RATING':
      return { kind: 'SATISFACTION_LOW_RATING', ticket, assigneeId: trigger.assigneeId };
    case 'INTERNAL_REQUEST_RESOLVED':
    case 'INTERNAL_REQUEST_REPLIED':
      return { kind: trigger.kind, ticket, openedBy: trigger.openedBy, by: trigger.by };
    case 'INTERNAL_REQUEST_ORIGIN_ENDED':
      return { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket, activeTeamMemberIds, by: trigger.by };
  }
}

/**
 * Records the personal notices an event deserves (SP-17): the policy says who, this stores one unread notice per recipient. For an SLA notice of a ticket nobody
 * has, it reads the supervisors of the ticket's help desk first (ADR-0058 §5). Idempotent per recipient and event, so a
 * redelivered event changes nothing. A ticket in triage gets none: it has no product, and nobody could open it from the bell (its own queue shows it).
 */
export class NotifyAgents {
  constructor(private readonly deps: NotifyAgentsDeps) {}

  async execute(command: NotifyAgentsCommand): Promise<Result<{ readonly recipients: number }, NotifyAgentsError>> {
    const { actor, trigger } = command;
    // The system tells of what happened; a rule (ADR-0085 §3, §5) only sends its own notice, and only on a ticket of its product.
    const byRule = actor.type === 'AUTOMATION' && trigger.kind === 'AUTOMATION_NOTICE';
    if (actor.type !== 'SYSTEM' && !byRule) return Err(new NotificationsNotAllowedError());
    if (actor.type === 'SYSTEM' && trigger.kind === 'AUTOMATION_NOTICE') return Err(new NotificationsNotAllowedError());
    const found = await this.deps.tickets.find(trigger.ticketId);
    if (found.isNone()) return Ok({ recipients: 0 });
    const ticket = found.unwrap();
    const { productId } = ticket;
    if (productId === null) return Ok({ recipients: 0 });
    if (actor.type === 'AUTOMATION' && actor.productId !== productId) return Err(new NotificationsNotAllowedError());
    const originEnded = await this.originEndedOf(command.trigger);
    if (command.trigger.kind === 'INTERNAL_REQUEST_ORIGIN_ENDED' && originEnded === null) return Ok({ recipients: 0 }); // the origin ticket is gone: nothing to say of it
    const recipients = this.deps.policy.recipientsOf(
      factOf(command.trigger, ticket, await this.supervisorsFor(command.trigger, ticket, productId), await this.teamMembersFor(command.trigger, ticket)),
    );
    const slaClock = 'clock' in command.trigger ? command.trigger.clock : null;
    const slaDueAt = 'dueAt' in command.trigger ? command.trigger.dueAt : null;
    const bounceCode = command.trigger.kind === 'REPLY_BOUNCED' ? command.trigger.bounceCode : null;
    const automation = command.trigger.kind === 'AUTOMATION_NOTICE' ? { ...command.trigger.automation } : null;
    const satisfactionRating = command.trigger.kind === 'SATISFACTION_LOW_RATING' ? command.trigger.rating : null;
    const satisfactionScale = command.trigger.kind === 'SATISFACTION_LOW_RATING' ? command.trigger.scale : null;
    const now = this.deps.clock.now();
    for (const recipientId of recipients) {
      const notice = AgentNotification.create(
        {
          id: this.deps.ids.next(),
          recipientId,
          kind: command.trigger.kind,
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          productId,
          slaClock,
          slaDueAt,
          bounceCode,
          automation,
          satisfactionRating,
          ...(satisfactionScale === null ? {} : { satisfactionScale }),
          ...(originEnded === null ? {} : { originEnded }),
          sourceEventId: command.sourceEventId,
        },
        now,
      );
      await storeNotice(this.deps.notifications, this.deps.announcing, notice, { actor: command.actor, sourceEventId: command.sourceEventId });
    }
    return Ok({ recipients: recipients.length });
  }

  /** ADR-0154 §2: the number and product of the origin ticket and the state it ended in, for the one kind that says it; `null` when the origin ticket is gone or in triage. */
  private async originEndedOf(trigger: NotificationTrigger): Promise<OriginEndedNoticeFacts | null> {
    if (trigger.kind !== 'INTERNAL_REQUEST_ORIGIN_ENDED') return null;
    const origin = await this.deps.tickets.find(trigger.originTicketId);
    if (origin.isNone() || origin.unwrap().productId === null) return null;
    return { ticketNumber: origin.unwrap().number, productId: origin.unwrap().productId as string, state: trigger.state };
  }

  /** ADR-0154 §2: the active members of the owner team of a dependent ticket nobody has; asked of nobody otherwise. */
  private async teamMembersFor(trigger: NotificationTrigger, ticket: NotifiedTicket): Promise<readonly string[]> {
    if (trigger.kind !== 'INTERNAL_REQUEST_ORIGIN_ENDED') return [];
    if (ticket.assigneeId !== null || ticket.ownerTeamId === null || this.deps.teamMembers === undefined) return [];
    return this.deps.teamMembers.activeMembersOf(ticket.ownerTeamId);
  }

  /**
   * The SUPERVISORs and above to tell, through one lookup for every SLA notice and every bounced reply: of the help desk that owns a ticket nobody has (ADR-0058 §5,
   * ADR-0061 §7), or of the team of an escalation's current leg nobody took (ADR-0058 §6). Asked of nobody otherwise.
   */
  private async supervisorsFor(trigger: NotificationTrigger, ticket: NotifiedTicket, productId: string): Promise<readonly string[]> {
    if (trigger.kind === 'ESCALATION_SLA_AT_RISK' || trigger.kind === 'ESCALATION_SLA_BREACHED') {
      return trigger.takerId !== null || this.deps.supervisors === undefined ? [] : this.deps.supervisors.supervisorsOf(trigger.teamId, productId);
    }
    if (trigger.kind !== 'SLA_AT_RISK' && trigger.kind !== 'SLA_BREACHED' && trigger.kind !== 'REPLY_BOUNCED') return [];
    if (ticket.assigneeId !== null || ticket.ownerTeamId === null || this.deps.supervisors === undefined) return [];
    return this.deps.supervisors.supervisorsOf(ticket.ownerTeamId, productId);
  }
}
