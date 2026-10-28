import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { AutomationNoticeFacts, NotificationBounceCode, NotificationKind, NotificationSlaClock } from '../../domain/agent-notification.js';

/** A notice as the bell lists it. */
export interface AgentNotificationRow {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly productId: string;
  /** Which customer clock, for an SLA notice; `null` otherwise. */
  readonly slaClock: NotificationSlaClock | null;
  /** Why the reply bounced, for a `REPLY_BOUNCED` notice; `null` otherwise. */
  readonly bounceCode: NotificationBounceCode | null;
  /** The rule and its text, for an `AUTOMATION_NOTICE` (ADR-0085 §3); `null` otherwise. */
  readonly automation: AutomationNoticeFacts | null;
  /** Star rating for `SATISFACTION_LOW_RATING`; `null` otherwise. */
  readonly satisfactionRating: number | null;
  /** The scale of that rating; absent for every other kind and on notices stored before it. */
  readonly satisfactionScale?: SatisfactionScale;
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

export interface AgentNotificationPageCriteria {
  readonly recipientId: string;
  /** Where the previous page ended: the id of its last row (UUIDv7: the order of creation, newest first). */
  readonly after?: string;
  readonly limit: number;
}

/** The read side of the personal notices of one agent, in the tenant of the context. It knows nothing of tickets: what the agent may see is asked of ticketing. */
export interface AgentNotificationReader {
  /** At most `limit` notices of the recipient, newest first, older than `after` when it is given. */
  page(criteria: AgentNotificationPageCriteria): Promise<readonly AgentNotificationRow[]>;
  /** The tickets the recipient has unread notices about, each once, those of the newest unread notices first: at most `limit`. */
  unreadTicketIds(recipientId: string, limit: number): Promise<readonly string[]>;
  /** How many unread notices the recipient has about these tickets, counted up to `cap`. */
  countUnread(recipientId: string, ticketIds: readonly string[], cap: number): Promise<number>;
}
