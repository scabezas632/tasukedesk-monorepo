import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { AutomationNoticeFacts, AvatarRemovalNoticeFacts, IncidentNoticeFacts, MaintenanceNoticeFacts, NotificationBounceCode, NotificationKind, NotificationSlaClock, OriginEndedNoticeFacts, PersonalDataErasureNoticeFacts, PersonalDataRequestNoticeFacts, RenameNoticeFacts, SubscriptionNoticeFacts } from '../../domain/agent-notification.js';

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
  /** ADR-0140 §2: what a `SUBSCRIPTION_TICKET` notice follows and why; absent for every other kind. The name is resolved when the bell lists it. */
  readonly subscription?: SubscriptionNoticeFacts;
  /** ADR-0154 §2: the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice and how it ended; absent for every other kind. */
  readonly originEnded?: OriginEndedNoticeFacts;
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

/** A notice with no ticket (`AGENT_RENAMED` and `AGENT_AVATAR_REMOVED`, ADR-0102 §3.6, §2.10; `MAINTENANCE_DUE` and `INCIDENT_DRAFTED`, ADR-0173 §2, §6; `PERSONAL_DATA_REQUEST_DUE` and `PERSONAL_DATA_ERASURE`, ADR-0191 §1, §4), as `GET /v1/me/account-notices` lists it. */
export interface AccountNoticeRow {
  readonly id: string;
  readonly kind: NotificationKind;
  /** Where the new name of an `AGENT_RENAMED` notice came from; `null` for every other kind. */
  readonly rename: RenameNoticeFacts | null;
  /** Why an administrator removed the agent's image, for an `AGENT_AVATAR_REMOVED` notice; `null` for every other kind. */
  readonly avatarRemoval: AvatarRemovalNoticeFacts | null;
  /** The maintenance of a `MAINTENANCE_DUE` notice; absent for every other kind. */
  readonly maintenance?: MaintenanceNoticeFacts;
  /** The draft of an `INCIDENT_DRAFTED` notice; absent for every other kind. */
  readonly incident?: IncidentNoticeFacts;
  /** The request of a `PERSONAL_DATA_REQUEST_DUE` notice; absent for every other kind. */
  readonly personalDataRequest?: PersonalDataRequestNoticeFacts;
  /** The erasure of a `PERSONAL_DATA_ERASURE` notice; absent for every other kind. */
  readonly personalDataErasure?: PersonalDataErasureNoticeFacts;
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
  /** At most `limit` notices of the recipient that have no ticket, newest first, older than `after` when it is given. The ticket reads above never see them. */
  accountPage(criteria: AgentNotificationPageCriteria): Promise<readonly AccountNoticeRow[]>;
  /** How many unread notices without a ticket the recipient has, counted up to `cap`. */
  countUnreadAccount(recipientId: string, cap: number): Promise<number>;
}
