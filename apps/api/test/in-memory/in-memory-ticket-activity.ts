import { isPageLimit } from '../../src/ticketing/application/ports/ticket-activity.store.js';
import type { TicketActivityPageCriteria, TicketActivityStore } from '../../src/ticketing/application/ports/ticket-activity.store.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { escalationOf } from '../../src/ticketing/application/ticket-activity.js';
import type { TicketActivityEntry } from '../../src/ticketing/application/ticket-activity.js';
import { TenantRows } from './tenant-rows.js';

/** Newest first: the instant, then the event id (UUIDv7 text sorts as its bytes do). */
const newestFirst = (a: TicketActivityEntry, b: TicketActivityEntry): number => b.occurredAt.getTime() - a.occurredAt.getTime() || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0);

/** Ids as Mongo keeps them: canonical lowercase text, or nothing for a value that is not an id. */
const canonical = (entry: TicketActivityEntry): TicketActivityEntry => ({ ...entry, ticketId: canonicalUuid(entry.ticketId) ?? entry.ticketId, eventId: canonicalUuid(entry.eventId) ?? entry.eventId });

/** Same contract as `MongoTicketActivityStore`: one history per ticket, per tenant. */
export class InMemoryTicketActivity implements TicketActivityStore {
  private readonly rows = new TenantRows<TicketActivityEntry>();

  /** What the projection wrote, for a test to read. */
  get entries(): readonly TicketActivityEntry[] {
    return this.rows.values();
  }

  append(entries: readonly TicketActivityEntry[]): Promise<void> {
    for (const entry of entries.map(canonical)) {
      const key = `${entry.ticketId}:${entry.eventId}`;
      if (this.rows.get(key) === undefined) this.rows.set(key, entry);
    }
    return Promise.resolve();
  }

  page(criteria: TicketActivityPageCriteria): Promise<readonly TicketActivityEntry[]> {
    const ticketId = canonicalUuid(criteria.ticketId);
    const afterId = criteria.after === undefined ? undefined : canonicalUuid(criteria.after.eventId);
    if (!isPageLimit(criteria.limit) || ticketId === undefined || (criteria.after !== undefined && afterId === undefined)) return Promise.resolve([]);
    const readable = new Set(criteria.escalationIds.flatMap((id) => canonicalUuid(id) ?? []));
    const after = criteria.after === undefined || afterId === undefined ? undefined : { occurredAt: criteria.after.occurredAt, eventId: afterId };
    const older = (entry: TicketActivityEntry): boolean =>
      after === undefined || entry.occurredAt < after.occurredAt || (entry.occurredAt.getTime() === after.occurredAt.getTime() && entry.eventId < after.eventId);
    const rows = this.rows
      .values()
      .filter((entry) => entry.ticketId === ticketId && older(entry))
      .filter((entry) => {
        const escalationId = escalationOf(entry.fact);
        return escalationId === null || readable.has(escalationId);
      })
      .sort(newestFirst)
      .slice(0, criteria.limit);
    return Promise.resolve(rows);
  }

  escalationIdsOf(ticketId: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    const ids = this.rows
      .values()
      .filter((entry) => entry.ticketId === id)
      .flatMap((entry) => escalationOf(entry.fact) ?? []);
    return Promise.resolve([...new Set(ids)]);
  }
}
