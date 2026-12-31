import type { AccountNoticeRow, AgentNotificationPageCriteria, AgentNotificationReader, AgentNotificationRow } from '../../src/notifications/application/ports/agent-notification.reader.js';
import { AgentNotification } from '../../src/notifications/domain/agent-notification.js';
import type { AgentNotificationRepository } from '../../src/notifications/domain/agent-notification.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** A notice of a ticket: what the rows of the bell hold (a notice about the agent, `AGENT_RENAMED`, is left out of them, like the Mongo store does). */
type TicketNotice = AgentNotification & { readonly ticketId: string; readonly ticketNumber: string; readonly productId: string };
const onATicket = (notice: AgentNotification): notice is TicketNotice => notice.ticketId !== null && notice.ticketNumber !== null && notice.productId !== null;

const rowOf = (notice: TicketNotice): AgentNotificationRow => ({
  id: notice.id,
  kind: notice.kind,
  ticketId: notice.ticketId,
  ticketNumber: notice.ticketNumber,
  productId: notice.productId,
  slaClock: notice.slaClock,
  automation: notice.automation ?? null,
  bounceCode: notice.bounceCode,
  satisfactionRating: notice.satisfactionRating,
  ...(notice.satisfactionScale == null ? {} : { satisfactionScale: notice.satisfactionScale }),
  ...(notice.subscription == null ? {} : { subscription: notice.subscription }),
  ...(notice.originEnded == null ? {} : { originEnded: notice.originEnded }),
  createdAt: notice.createdAt,
  readAt: notice.readAt,
});

/** Same contract as `MongoAgentNotifications`: the store and the read side of the personal notices, per tenant. */
export class InMemoryAgentNotifications implements AgentNotificationRepository, AgentNotificationReader {
  private readonly rows = new TenantRows<AgentNotification>();

  add(notice: AgentNotification): Promise<boolean> {
    const duplicate = this.rows.values().some((row) => row.recipientId === notice.recipientId && row.sourceEventId === notice.sourceEventId);
    if (!duplicate) this.rows.set(notice.id, notice);
    return Promise.resolve(!duplicate);
  }

  findOf(recipientId: string, id: string): Promise<Option<AgentNotification>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined || row.recipientId !== recipientId ? None : Some(row));
  }

  markRead(recipientId: string, id: string, at: Date): Promise<void> {
    const row = this.rows.get(id);
    if (row !== undefined && row.recipientId === recipientId) this.rows.set(id, AgentNotification.markRead(row, at));
    return Promise.resolve();
  }

  markAllRead(recipientId: string, at: Date): Promise<void> {
    for (const row of this.rows.values()) if (row.recipientId === recipientId) this.rows.set(row.id, AgentNotification.markRead(row, at));
    return Promise.resolve();
  }

  page(criteria: AgentNotificationPageCriteria): Promise<readonly AgentNotificationRow[]> {
    const rows = this.rows
      .values()
      .filter(onATicket)
      .filter((row) => row.recipientId === criteria.recipientId && (criteria.after === undefined || row.id < criteria.after))
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  unreadTicketIds(recipientId: string, limit: number): Promise<readonly string[]> {
    const newestFirst = this.rows
      .values()
      .filter(onATicket)
      .filter((row) => row.recipientId === recipientId && row.readAt === null)
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve([...new Set(newestFirst.map((row) => row.ticketId))].slice(0, limit));
  }

  countUnread(recipientId: string, ticketIds: readonly string[], cap: number): Promise<number> {
    return Promise.resolve(Math.min(cap, this.rows.values().filter((row) => row.recipientId === recipientId && row.readAt === null && row.ticketId !== null && ticketIds.includes(row.ticketId)).length));
  }

  accountPage(criteria: AgentNotificationPageCriteria): Promise<readonly AccountNoticeRow[]> {
    const rows = this.rows
      .values()
      .filter((row) => row.ticketId === null && row.recipientId === criteria.recipientId && (criteria.after === undefined || row.id < criteria.after))
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map((row) => ({ id: row.id, kind: row.kind, rename: row.rename ?? null, avatarRemoval: row.avatarRemoval ?? null, ...(row.maintenance == null ? {} : { maintenance: row.maintenance }), ...(row.incident == null ? {} : { incident: row.incident }), ...(row.personalDataRequest == null ? {} : { personalDataRequest: row.personalDataRequest }), ...(row.personalDataErasure == null ? {} : { personalDataErasure: row.personalDataErasure }), createdAt: row.createdAt, readAt: row.readAt })));
  }

  countUnreadAccount(recipientId: string, cap: number): Promise<number> {
    return Promise.resolve(Math.min(cap, this.rows.values().filter((row) => row.recipientId === recipientId && row.readAt === null && row.ticketId === null).length));
  }

  /** Everything stored in the tenant of the test, for assertions. */
  all(): AgentNotification[] {
    return this.rows.values();
  }
}
