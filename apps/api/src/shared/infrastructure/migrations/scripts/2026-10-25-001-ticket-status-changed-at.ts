import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and words as they were when it was written, never imported from code that may change. */
const TICKETS = 'tickets';
const OUTBOX = 'outbox';
const TICKET_AGGREGATE = 'Ticket';
/** The events of a ticket that put it in a status: its opening or import, a change of status, a reopening, its discard, restore and classification. */
const STATUS_ENTERED = [
  'ticketing.ticket-opened',
  'ticketing.ticket-imported',
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-discarded',
  'ticketing.ticket-restored',
  'ticketing.ticket-triaged',
];
const PAGE = 500;

interface TicketRow {
  _id: unknown;
  createdAt: Date;
}

/** One key per id, whatever the driver hands back for it (a BSON UUID, or a string in an old fixture). */
const keyOf = (id: unknown): string => (typeof id === 'object' && id !== null && 'toString' in id ? (id as { toString(encoding: string): string }).toString('hex') : String(id));

/**
 * ADR-0085 §1 (clarification of 2026-10-24): a rule by time counts from when the ticket entered its current status, which the ticket keeps as
 * `statusChangedAt` since P18 (2026-10-13). A ticket stored before P18 and not written since has no such field; the repository reads it as the creation,
 * but the hourly check asks the store for a range on the field, which never holds a missing one. Such a ticket gets the best instant known: the latest
 * event of the ticket that put it in a status (the outbox keeps every event, ADR-0021; the per-ticket history started after P18 and has no line for these
 * tickets), else its creation. Idempotent: it writes only where no instant is stored, so a rerun, or a ticket written since, keeps what it has.
 */
export const ticketStatusChangedAt = {
  id: '2026-10-25-001-ticket-status-changed-at',
  target: 'organization',
  // The runner passes its context second (`MigrationContext`), which this migration does not need: the page size, for its tests, comes after it.
  async up(db: MigrationDb, _context?: MigrationContext, page = PAGE): Promise<void> {
    const tickets = db.collection<TicketRow>(TICKETS);
    const outbox = db.collection(OUTBOX);
    for (;;) {
      // Every ticket written below leaves the filter, so the next read is the next page.
      const rows = await tickets.find({ statusChangedAt: { $exists: false } }, { projection: { _id: 1, createdAt: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) return;
      const latest = await outbox
        .aggregate<{ _id: unknown; at: Date }>([
          { $match: { aggregateType: TICKET_AGGREGATE, aggregateId: { $in: rows.map((row) => row._id) }, type: { $in: STATUS_ENTERED } } },
          { $group: { _id: '$aggregateId', at: { $max: '$occurredAt' } } },
        ])
        .toArray();
      const enteredAt = new Map(latest.map((entry) => [keyOf(entry._id), entry.at]));
      await tickets.bulkWrite(
        rows.map((row) => {
          const event = enteredAt.get(keyOf(row._id));
          const at = event !== undefined && event > row.createdAt ? event : row.createdAt;
          return { updateOne: { filter: { _id: row._id, statusChangedAt: { $exists: false } }, update: { $set: { statusChangedAt: at } } } };
        }),
      );
      if (rows.length < page) return;
    }
  },
} satisfies Migration;
