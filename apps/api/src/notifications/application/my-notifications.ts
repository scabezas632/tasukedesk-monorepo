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
import type { SubscriptionNoticeFacts } from '../domain/agent-notification.js';
import type { AgentNotificationReader, AgentNotificationRow } from './ports/agent-notification.reader.js';
import type { NotifiedTicketDirectory } from './ports/notified-ticket.directory.js';
import type { SubscribableCustomers } from './ports/subscribable-customers.js';

type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

/**
 * The policy of the personal notices (SP-17, golden rule 9): an agent reads and marks only their own, and only those of tickets they may still see (ticketing
 * decides that, through `NotifiedTicketDirectory`). Anybody else is refused.
 */
const agentOf = (actor: ActorRef): Result<AgentActor, NotificationsNotAllowedError> => (actor.type === 'AGENT' ? Ok(actor) : Err(new NotificationsNotAllowedError()));

/**
 * How many store pages one list call reads at most while it skips notices of tickets the agent no longer sees. A run longer than that ends the page early, with a
 * cursor after the last notice read: the client asks again, and never gets a notice twice.
 */
const MAX_BATCHES = 4;

/**
 * The unread count is what the bell shows, and it shows "99+" past 99: it counts up to `MAX_UNREAD_COUNTED`, over the tickets of the agent's newest
 * `MAX_UNREAD_TICKETS` unread ones. So each poll costs the same however many notices an agent leaves unread (they are kept 90 days).
 */
export const MAX_UNREAD_COUNTED = 100;
export const MAX_UNREAD_TICKETS = 200;

async function unreadCountOf(actor: AgentActor, notifications: AgentNotificationReader, tickets: NotifiedTicketDirectory): Promise<number> {
  const ticketIds = await notifications.unreadTicketIds(actor.agentId, MAX_UNREAD_TICKETS);
  if (ticketIds.length === 0) return 0;
  const visible = await tickets.visibleTo(actor, ticketIds);
  return visible.size === 0 ? 0 : notifications.countUnread(actor.agentId, [...visible], MAX_UNREAD_COUNTED);
}

export interface MyNotificationsReadDeps {
  readonly notifications: AgentNotificationReader;
  readonly tickets: NotifiedTicketDirectory;
}

export interface ListMyNotificationsDeps extends MyNotificationsReadDeps {
  /** ADR-0140 §2: the current name of the contact or company a `SUBSCRIPTION_TICKET` notice follows, for the reader. */
  readonly customers: SubscribableCustomers;
}

/** A notice as the list returns it: ADR-0140 §2 adds the CURRENT name of what a subscription notice follows, `null` when the reader can no longer read it. */
export type MyNotificationRow = Omit<AgentNotificationRow, 'subscription'> & { readonly subscription?: SubscriptionNoticeFacts & { readonly name: string | null } };

export interface ListMyNotificationsQuery extends PageQuery {
  readonly actor: ActorRef;
}

export interface MyNotificationsPage {
  readonly items: readonly MyNotificationRow[];
  readonly nextCursor: string | null;
  /** Every unread notice the agent may see, not only this page's. */
  readonly unreadCount: number;
}

/** `GET /v1/me/notifications`: the agent's notices, newest first, a page at a time, with the unread count. */
export class ListMyNotifications {
  constructor(private readonly deps: ListMyNotificationsDeps) {}

  async execute(query: ListMyNotificationsQuery): Promise<Result<MyNotificationsPage, NotificationsNotAllowedError | InvalidListQueryError>> {
    const agent = agentOf(query.actor);
    if (agent.isErr()) return agent;
    const actor = agent.unwrap();
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const { limit } = bounds;

    const shown: AgentNotificationRow[] = [];
    let after = bounds.after;
    let exhausted = false;
    for (let batch = 0; batch < MAX_BATCHES && shown.length <= limit; batch += 1) {
      const rows = await this.deps.notifications.page({ recipientId: actor.agentId, limit: limit + 1, ...(after === undefined ? {} : { after }) });
      const visible = rows.length === 0 ? new Set<string>() : await this.deps.tickets.visibleTo(actor, [...new Set(rows.map((row) => row.ticketId))]);
      for (const row of rows) {
        if (visible.has(row.ticketId)) shown.push(row);
        if (shown.length > limit) break;
      }
      after = rows[rows.length - 1]?.id;
      if (rows.length <= limit) {
        exhausted = true;
        break;
      }
    }

    const items = shown.slice(0, limit);
    const last = items[items.length - 1];
    // One more visible notice than the page: the next page starts after the last one shown. A run of hidden ones cut short: after the last one read.
    const nextCursor = shown.length > limit && last !== undefined ? encodeIdCursor(last.id) : !exhausted && after !== undefined ? encodeIdCursor(after) : null;
    return Ok({ items: await this.named(actor, items), nextCursor, unreadCount: await unreadCountOf(actor, this.deps.notifications, this.deps.tickets) });
  }

  /** The names of the contacts and companies the page's subscription notices follow, as the reader reads them NOW, in one lookup for the whole page. */
  private async named(actor: AgentActor, items: readonly AgentNotificationRow[]): Promise<readonly MyNotificationRow[]> {
    const targets = [...new Map(items.flatMap((item) => (item.subscription === undefined ? [] : [[`${item.subscription.target}/${item.subscription.targetId}`, { target: item.subscription.target, targetId: item.subscription.targetId }] as const]))).values()];
    if (targets.length === 0) return items as readonly MyNotificationRow[];
    const names = new Map((await this.deps.customers.namesOf(actor, targets)).map((found) => [`${found.target}/${found.targetId}`, found.name]));
    return items.map(({ subscription, ...row }) => (subscription === undefined ? row : { ...row, subscription: { ...subscription, name: names.get(`${subscription.target}/${subscription.targetId}`) ?? null } }));
  }
}

/** `GET /v1/me/notifications/unread-count`: what the bell polls. Cheap: no page is read. */
export class CountMyUnreadNotifications {
  constructor(private readonly deps: MyNotificationsReadDeps) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<{ readonly unreadCount: number }, NotificationsNotAllowedError>> {
    const agent = agentOf(query.actor);
    if (agent.isErr()) return agent;
    return Ok({ unreadCount: await unreadCountOf(agent.unwrap(), this.deps.notifications, this.deps.tickets) });
  }
}

export interface MarkNotificationReadCommand {
  readonly actor: ActorRef;
  /** As the caller typed it: any letter case finds the notice. */
  readonly notificationId: string;
}

/** `POST /v1/me/notifications/:id/read`: one notice read. Idempotent. A notice the agent may not see does not exist for them. */
export class MarkNotificationRead {
  constructor(private readonly deps: { readonly notices: AgentNotificationRepository; readonly tickets: NotifiedTicketDirectory; readonly clock: Clock }) {}

  async execute(command: MarkNotificationReadCommand): Promise<Result<void, NotificationsNotAllowedError | NotificationNotFoundError>> {
    const agent = agentOf(command.actor);
    if (agent.isErr()) return agent;
    const actor = agent.unwrap();
    const id = canonicalUuid(command.notificationId);
    if (id === undefined) return Err(new NotificationNotFoundError());
    const found = await this.deps.notices.findOf(actor.agentId, id);
    if (found.isNone()) return Err(new NotificationNotFoundError());
    const { ticketId } = found.unwrap();
    // A notice about the agent (no ticket, ADR-0102 §3.6) is theirs to read; one of a ticket only while they may still see it.
    if (ticketId !== null && !(await this.deps.tickets.visibleTo(actor, [ticketId])).has(ticketId)) return Err(new NotificationNotFoundError());
    await this.deps.notices.markRead(actor.agentId, id, this.deps.clock.now());
    return Ok(undefined);
  }
}

/** `POST /v1/me/notifications/read-all`: every notice of the agent read, hidden ones too (they stay hidden). Idempotent. */
export class MarkAllNotificationsRead {
  constructor(private readonly deps: { readonly notices: AgentNotificationRepository; readonly clock: Clock }) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<void, NotificationsNotAllowedError>> {
    const agent = agentOf(command.actor);
    if (agent.isErr()) return agent;
    await this.deps.notices.markAllRead(agent.unwrap().agentId, this.deps.clock.now());
    return Ok(undefined);
  }
}
