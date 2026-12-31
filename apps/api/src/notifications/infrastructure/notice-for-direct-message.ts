import type { DirectMessageNotice, NoticesForDirectMessage } from '../../slack/application/ports/notice-for-direct-message.js';
import type { NotificationSlaClock } from '../domain/agent-notification.js';
import type { AgentActors } from '../../shared/application/agent-actors.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { NotifiedTicketDirectory } from '../application/ports/notified-ticket.directory.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

/**
 * What the Slack context asks of the notifications context to tell a notice as a direct message (ADR-0140 §3): the notice, reduced to the facts the message may carry
 * (no ticket facts beyond its id and number, never a message, a note or a field value), and whether the agent still sees its ticket, by the same rule as the bell
 * (`NotifiedTicketDirectory.visibleTo`) over the agent as they are NOW (golden rule 9). The due time of a customer SLA clock is the ticket's now
 * (`NotifiedTicketDirectory.find`); an escalation's level clock is stored on its notice (ADR-0140 §4), which does not know its escalation.
 */
export class NotificationsNoticeForDirectMessage implements NoticesForDirectMessage {
  constructor(
    private readonly notifications: Pick<AgentNotificationRepository, 'findOf'>,
    private readonly agents: AgentActors,
    private readonly tickets: Pick<NotifiedTicketDirectory, 'find' | 'visibleTo'>,
  ) {}

  async noticeOf(recipientId: string, noticeId: string): Promise<DirectMessageNotice | undefined> {
    const found = await this.notifications.findOf(recipientId, noticeId);
    if (found.isNone()) return undefined;
    const notice = found.unwrap();
    const request = notice.personalDataRequest ?? notice.personalDataErasure;
    return {
      id: notice.id,
      kind: notice.kind,
      ticketId: notice.ticketId,
      ticketNumber: notice.ticketNumber,
      productId: notice.productId,
      slaClock: notice.slaClock,
      slaDueAt: await this.dueAtOf(notice.ticketId, notice.slaClock, notice.slaDueAt ?? null),
      automation: notice.automation == null ? null : { ruleName: notice.automation.ruleName, text: notice.automation.text },
      subscription:
        notice.subscription == null || notice.ticketId === null
          ? null
          : { target: notice.subscription.target, targetId: notice.subscription.targetId, reason: notice.subscription.reason, current: await this.stillHas(notice.ticketId, notice.subscription) },
      maintenance: notice.maintenance == null ? null : { bulletinId: notice.maintenance.bulletinId, moment: notice.maintenance.moment },
      incident: notice.incident == null ? null : { bulletinId: notice.incident.bulletinId },
      personalData: request == null ? null : { requestId: request.requestId },
    };
  }

  /** Whether the ticket has, now, the contact or the company a subscription notice follows. */
  private async stillHas(ticketId: string, followed: { readonly target: 'CONTACT' | 'COMPANY'; readonly targetId: string }): Promise<boolean> {
    const ticket = await this.tickets.find(ticketId);
    if (ticket.isNone()) return false;
    const { contactId, companyId } = ticket.unwrap();
    return (followed.target === 'CONTACT' ? contactId : companyId) === followed.targetId;
  }

  /**
   * When the clock a notice names is due: an escalation's level clock (`TAKE`, `RESOLVE`) from the instant its notice stored, because the notice does not know its
   * escalation (`null` on a notice made before it kept it); a customer clock from the ticket now; `null` for any other clock or a ticket that is gone.
   */
  private async dueAtOf(ticketId: string | null, clock: NotificationSlaClock | null, stored: Date | null): Promise<Date | null> {
    if (clock === 'TAKE' || clock === 'RESOLVE') return stored;
    if (ticketId === null || (clock !== 'FIRST_RESPONSE' && clock !== 'RESOLUTION')) return null;
    const ticket = await this.tickets.find(ticketId);
    return ticket.isNone() ? null : (ticket.unwrap().slaDueAt?.[clock] ?? null);
  }

  async agentSeesTicket(tenantId: TenantId, agentId: string, ticketId: string): Promise<boolean> {
    const actor = await this.agents.actorOf(tenantId, agentId);
    if (actor.isNone()) return false;
    return (await this.tickets.visibleTo(actor.unwrap(), [ticketId])).has(ticketId);
  }
}
