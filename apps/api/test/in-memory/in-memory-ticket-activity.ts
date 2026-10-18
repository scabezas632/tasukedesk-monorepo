import type { TicketActivityPageCriteria, TicketActivityStore } from '../../src/ticketing/application/ports/ticket-activity.store.js';
import { escalationOf } from '../../src/ticketing/application/ticket-activity.js';
import type { TicketActivityEntry } from '../../src/ticketing/application/ticket-activity.js';
import { TenantRows } from './tenant-rows.js';

/** Newest first: the instant, then the event id (UUIDv7 text sorts as its bytes do). */
const newestFirst = (a: TicketActivityEntry, b: TicketActivityEntry): number => b.occurredAt.getTime() - a.occurredAt.getTime() || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0);

/** Same contract as `MongoTicketActivityStore`: one history per ticket, per tenant. */
export class InMemoryTicketActivity implements TicketActivityStore {
  private readonly rows = new TenantRows<TicketActivityEntry>();

  /** What the projection wrote, for a test to read. */
  get entries(): readonly TicketActivityEntry[] {
    return this.rows.values();
  }

  append(entries: readonly TicketActivityEntry[]): Promise<void> {
    for (const entry of entries) {
      const key = `${entry.ticketId}:${entry.eventId}`;
      if (this.rows.get(key) === undefined) this.rows.set(key, entry);
    }
    return Promise.resolve();
  }

  page(criteria: TicketActivityPageCriteria): Promise<readonly TicketActivityEntry[]> {
    const readable = new Set(criteria.escalationIds);
    const after = criteria.after;
    const older = (entry: TicketActivityEntry): boolean =>
      after === undefined || entry.occurredAt < after.occurredAt || (entry.occurredAt.getTime() === after.occurredAt.getTime() && entry.eventId < after.eventId);
    const rows = this.rows
      .values()
      .filter((entry) => entry.ticketId === criteria.ticketId && older(entry))
      .filter((entry) => {
        const escalationId = escalationOf(entry.fact);
        return escalationId === null || readable.has(escalationId);
      })
      .sort(newestFirst)
      .slice(0, criteria.limit);
    return Promise.resolve(rows);
  }

  escalationIdsOf(ticketId: string): Promise<readonly string[]> {
    const ids = this.rows
      .values()
      .filter((entry) => entry.ticketId === ticketId)
      .flatMap((entry) => escalationOf(entry.fact) ?? []);
    return Promise.resolve([...new Set(ids)]);
  }
}
