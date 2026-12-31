import { encodeIdCursor, pageBounds } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';
import { NotificationNotFoundError, NotificationsNotAllowedError } from '../domain/notification.errors.js';
import type { AccountNoticeRow, AgentNotificationReader } from './ports/agent-notification.reader.js';

type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

/**
 * ADR-0102 §3.6: the agent's notices that have no ticket: those about themself (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`), the hour of a maintenance they published
 * (`MAINTENANCE_DUE`, ADR-0173 §2) and the draft that an alert left (`INCIDENT_DRAFTED`, §6), and a request about personal data that is about to be due
 * (`PERSONAL_DATA_REQUEST_DUE`, ADR-0191 §1) or whose erasure did not start, stopped or finished (`PERSONAL_DATA_ERASURE`, §4). The bell's ticket list (`/v1/me/notifications`) cannot carry them, so they are listed, counted and marked apart; the panel merges both.
 * The policy (golden rule 9): an agent reads and marks only their own; there is no ticket whose visibility to ask about. Anybody else is refused.
 */
const agentOf = (actor: ActorRef): Result<AgentActor, NotificationsNotAllowedError> => (actor.type === 'AGENT' ? Ok(actor) : Err(new NotificationsNotAllowedError()));

/** The bell shows "99+" past 99, as for the ticket notices: the count stops there, so a poll costs the same however many stay unread. */
export const MAX_UNREAD_ACCOUNT_NOTICES = 100;

export interface MyAccountNoticesPage {
  readonly items: readonly AccountNoticeRow[];
  readonly nextCursor: string | null;
  /** The unread account notices of the agent, not only this page's, counted up to {@link MAX_UNREAD_ACCOUNT_NOTICES}: a larger number reads as that cap. */
  readonly unreadCount: number;
}

/** `GET /v1/me/account-notices`: the agent's notices without a ticket, newest first, a page at a time, with their unread count (capped at {@link MAX_UNREAD_ACCOUNT_NOTICES}). */
export class ListMyAccountNotices {
  constructor(private readonly deps: { readonly notifications: AgentNotificationReader }) {}

  async execute(query: PageQuery & { readonly actor: ActorRef }): Promise<Result<MyAccountNoticesPage, NotificationsNotAllowedError | InvalidListQueryError>> {
    const agent = agentOf(query.actor);
    if (agent.isErr()) return agent;
    const { agentId } = agent.unwrap();
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const rows = await this.deps.notifications.accountPage({ recipientId: agentId, limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    const items = rows.slice(0, bounds.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > bounds.limit && last !== undefined ? encodeIdCursor(last.id) : null;
    return Ok({ items, nextCursor, unreadCount: await this.deps.notifications.countUnreadAccount(agentId, MAX_UNREAD_ACCOUNT_NOTICES) });
  }
}

/** `GET /v1/me/account-notices/unread-count`: what the bell polls next to the ticket notices' count, capped at {@link MAX_UNREAD_ACCOUNT_NOTICES}. */
export class CountMyUnreadAccountNotices {
  constructor(private readonly deps: { readonly notifications: AgentNotificationReader }) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<{ readonly unreadCount: number }, NotificationsNotAllowedError>> {
    const agent = agentOf(query.actor);
    if (agent.isErr()) return agent;
    return Ok({ unreadCount: await this.deps.notifications.countUnreadAccount(agent.unwrap().agentId, MAX_UNREAD_ACCOUNT_NOTICES) });
  }
}

/** `POST /v1/me/account-notices/:id/read`: one account notice read. Idempotent. A notice of a ticket is not an account notice: it does not exist here. */
export class MarkAccountNoticeRead {
  constructor(private readonly deps: { readonly notices: AgentNotificationRepository; readonly clock: Clock }) {}

  async execute(command: { readonly actor: ActorRef; readonly notificationId: string }): Promise<Result<void, NotificationsNotAllowedError | NotificationNotFoundError>> {
    const agent = agentOf(command.actor);
    if (agent.isErr()) return agent;
    const { agentId } = agent.unwrap();
    const id = canonicalUuid(command.notificationId);
    if (id === undefined) return Err(new NotificationNotFoundError());
    const found = await this.deps.notices.findOf(agentId, id);
    if (found.isNone() || found.unwrap().ticketId !== null) return Err(new NotificationNotFoundError());
    await this.deps.notices.markRead(agentId, id, this.deps.clock.now());
    return Ok(undefined);
  }
}
