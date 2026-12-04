import type { AgentActors } from '../../shared/application/agent-actors.js';
import type { ActorRef, ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentNotification, NotificationKind } from '../domain/agent-notification.js';
import type { SubscriptionNoticeFacts, SubscriptionNoticeReason } from '../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import type { SubscriptionTargetRef } from '../domain/customer-subscription.js';
import type { CustomerSubscriptionRepository } from '../domain/customer-subscription.repository.js';
import { NotificationsNotAllowedError } from '../domain/notification.errors.js';
import type { NotifiedTicketDirectory } from './ports/notified-ticket.directory.js';
import type { NoticeAnnouncing } from './record-notice.js';
import { storeNotice } from './record-notice.js';

/**
 * What of ticketing's events deserves a notice to the followers of a contact or a company (ADR-0140 §2), as the handler reads it: ids only.
 * `TICKET_OPENED` is any ticket that is born (new, follow-up, split, moved to another product) or classified out of triage into a product; `TICKET_COMPANY_LINKED` an
 * existing ticket that took `companyId`.
 */
export type SubscriptionTrigger =
  | { readonly kind: 'TICKET_OPENED'; readonly ticketId: string }
  | { readonly kind: 'TICKET_COMPANY_LINKED'; readonly ticketId: string; readonly companyId: string };

export interface NotifySubscribersCommand {
  /** The system, in the tenant of the event. */
  readonly actor: ActorRef;
  /** The id of the event: the dedupe key of the notices it makes. */
  readonly sourceEventId: string;
  readonly trigger: SubscriptionTrigger;
  /** Who caused the event (its envelope's actor): an agent among the followers is not told of what they did themself. */
  readonly causedBy: ActorSummary;
}

export interface NotifySubscribersDeps {
  readonly notifications: AgentNotificationRepository;
  readonly tickets: NotifiedTicketDirectory;
  readonly subscriptions: CustomerSubscriptionRepository;
  /** Builds each follower's actor as it is NOW, to ask what they see (golden rule 9: roles and teams come from Tasuke Desk). */
  readonly agents: AgentActors;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly announcing?: NoticeAnnouncing;
}

/**
 * ADR-0140 §2: tells the agents who follow a contact or a company that a ticket of theirs opened, or that a ticket was linked to the company, with one
 * `SUBSCRIPTION_TICKET` notice per agent and ticket (a person who follows the contact AND the company is told once, as a contact follower). A ticket in triage tells
 * nobody yet: it does once it is classified into a product, as a ticket that opens there. Only the system sends it, and the agent who caused it is left out. Visibility is checked HERE, when the notice is created, with the
 * same rule as the bell (`NotifiedTicketDirectory.visibleTo`), because a Slack direct message cannot be hidden afterwards; a deactivated or unknown agent has no actor and
 * is told nothing. Idempotent per recipient and event, like every notice.
 */
export class NotifySubscribers {
  constructor(private readonly deps: NotifySubscribersDeps) {}

  async execute(command: NotifySubscribersCommand): Promise<Result<{ readonly recipients: number }, NotificationsNotAllowedError>> {
    const { actor, trigger } = command;
    if (actor.type !== 'SYSTEM') return Err(new NotificationsNotAllowedError());
    const found = await this.deps.tickets.find(trigger.ticketId);
    if (found.isNone()) return Ok({ recipients: 0 });
    const ticket = found.unwrap();
    if (ticket.productId === null) return Ok({ recipients: 0 });

    const reason: SubscriptionNoticeReason = trigger.kind === 'TICKET_OPENED' ? 'OPENED' : 'LINKED';
    const followed: SubscriptionTargetRef[] =
      trigger.kind === 'TICKET_OPENED'
        ? [...(ticket.contactId == null ? [] : [{ target: 'CONTACT' as const, targetId: ticket.contactId }]), ...(ticket.companyId == null ? [] : [{ target: 'COMPANY' as const, targetId: ticket.companyId }])]
        : [{ target: 'COMPANY', targetId: trigger.companyId }];
    if (followed.length === 0) return Ok({ recipients: 0 });

    const facts = new Map<string, SubscriptionNoticeFacts>();
    for (const subscriber of await this.deps.subscriptions.subscribersOf(followed)) {
      if (command.causedBy.type === 'AGENT' && command.causedBy.id === subscriber.agentId) continue;
      const current = facts.get(subscriber.agentId);
      // One notice per agent: the contact, the more specific of the two, wins.
      if (current === undefined || (current.target === 'COMPANY' && subscriber.target === 'CONTACT')) facts.set(subscriber.agentId, { target: subscriber.target, targetId: subscriber.targetId, reason });
    }

    const now = this.deps.clock.now();
    let told = 0;
    for (const [agentId, subscription] of facts) {
      const reader = await this.deps.agents.actorOf(actor.tenantId, agentId);
      if (reader.isNone() || !(await this.deps.tickets.visibleTo(reader.unwrap(), [ticket.id])).has(ticket.id)) continue;
      const notice = AgentNotification.create(
        {
          id: this.deps.ids.next(),
          recipientId: agentId,
          kind: NotificationKind.SUBSCRIPTION_TICKET,
          ticketId: ticket.id,
          ticketNumber: ticket.number,
          productId: ticket.productId,
          slaClock: null,
          bounceCode: null,
          subscription,
          sourceEventId: command.sourceEventId,
        },
        now,
      );
      await storeNotice(this.deps.notifications, this.deps.announcing, notice, { actor, sourceEventId: command.sourceEventId });
      told += 1;
    }
    return Ok({ recipients: told });
  }
}
