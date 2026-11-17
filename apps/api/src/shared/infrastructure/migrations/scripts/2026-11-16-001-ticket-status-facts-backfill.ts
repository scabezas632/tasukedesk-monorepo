import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names, words and shapes as they were when it was written, never imported from code that may change. */
const TICKETS = 'tickets';
const OUTBOX = 'outbox';
const CATALOGS = 'status_catalogs';
const FACTS = 'ticket_status_facts';
const TICKET_AGGREGATE = 'Ticket';
const PAGE = 500;

/** The seven events that put a ticket into a state (ADR-0114 §1): the live handler `analytics-ticket-status-facts` consumes the same ones. */
const OPENED = 'ticketing.ticket-opened';
const TRIAGED = 'ticketing.ticket-triaged';
const STATUS_CHANGED = 'ticketing.ticket-status-changed';
const REOPENED = 'ticketing.ticket-reopened';
const DISCARDED = 'ticketing.ticket-discarded';
const RESTORED = 'ticketing.ticket-restored';
const IMPORTED = 'ticketing.ticket-imported';
const STATUS_EVENTS = [OPENED, TRIAGED, STATUS_CHANGED, REOPENED, DISCARDED, RESTORED, IMPORTED];

interface TicketRow {
  _id: Binary;
  tenantId: Binary;
}

interface OutboxRow {
  aggregateId: unknown;
  aggregateVersion: number;
  type: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

interface CatalogRow {
  _id: unknown;
  statuses?: Array<{ id: unknown; category: string }>;
}

/** The stored shape of a mark (ADR-0114 §1). */
interface MarkDoc {
  version: number;
  at: Date;
  kind: 'STATUS' | 'TRIAGE' | 'DISCARDED';
  productId: Binary | null;
  statusId: Binary | null;
  statusCategory: string | null;
  final: boolean;
}

interface TicketFacts {
  excluded: boolean;
  marks: MarkDoc[];
  origin: Binary | null;
}

/** One key per id, whatever the driver hands back for it (a BSON UUID) or the payload carries (canonical text). */
const hexOf = (id: unknown): string => (typeof id === 'object' && id !== null && 'toString' in id ? (id as { toString(encoding: string): string }).toString('hex') : String(id).replaceAll('-', '')).toLowerCase();

const optionalBinary = (id: unknown): Binary | null => (typeof id === 'string' ? toBinary(id) : null);

type Categories = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** Archived statuses included: the catalog keeps a status for good, so the category of a retired one is still known. A status the catalog lacks is stored as no category, never a total. */
const categoriesOf = (catalogs: readonly CatalogRow[]): Categories =>
  new Map(catalogs.map((catalog) => [hexOf(catalog._id), new Map((catalog.statuses ?? []).map((status) => [hexOf(status.id), status.category]))]));

/** The mark an event decides, as the live handler stores it; the version and the instant come from the outbox row. `null` for `ticket-imported`, which marks nothing. */
const markOf = (row: OutboxRow, categories: Categories): MarkDoc | null => {
  const data = row.payload;
  const base = { version: row.aggregateVersion, at: row.occurredAt };
  const productId = optionalBinary(data['productId']);
  const looked = (): MarkDoc => {
    const category = typeof data['productId'] === 'string' && typeof data['statusId'] === 'string' ? categories.get(hexOf(data['productId']))?.get(hexOf(data['statusId'])) : undefined;
    return { ...base, kind: 'STATUS', productId, statusId: optionalBinary(data['statusId']), statusCategory: category ?? null, final: false };
  };
  switch (row.type) {
    case OPENED:
      return productId === null ? { ...base, kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false } : looked();
    case TRIAGED:
    case RESTORED:
      return looked();
    case STATUS_CHANGED:
      return { ...base, kind: 'STATUS', productId, statusId: optionalBinary(data['toStatusId']), statusCategory: String(data['to']), final: false };
    case REOPENED:
      return { ...base, kind: 'STATUS', productId, statusId: optionalBinary(data['toStatusId']), statusCategory: 'OPEN', final: false };
    case DISCARDED:
      return { ...base, kind: 'DISCARDED', productId, statusId: null, statusCategory: null, final: data['reason'] === 'MOVED' };
    default:
      return null;
  }
};

/** The marks of a ticket from its events, once per version (the first one read wins, as the live guard does), and its exclusion and origin. */
const factsOf = (rows: readonly OutboxRow[], categories: Categories): TicketFacts => {
  const byVersion = new Map<number, MarkDoc>();
  let excluded = false;
  let origin: Binary | null = null;
  for (const row of rows) {
    if (row.type === IMPORTED) {
      excluded = true;
      continue;
    }
    const mark = markOf(row, categories);
    if (mark !== null && !byVersion.has(mark.version)) byVersion.set(mark.version, mark);
    if (row.type === OPENED && origin === null && row.payload['originKind'] === 'MOVE') origin = optionalBinary(row.payload['originTicketId']);
  }
  return { excluded, marks: [...byVersion.values()].sort((a, b) => a.version - b.version), origin };
};

/** The marks that count: none after a `MOVED` discard, which no later mark undoes (the array is kept in version order). */
const EFFECTIVE = {
  $let: {
    vars: { final: { $indexOfArray: ['$marks.final', true] } },
    in: { $cond: [{ $eq: ['$$final', -1] }, '$marks', { $slice: ['$marks', { $add: ['$$final', 1] }] }] },
  },
};

/**
 * The three derived fields, computed from the marks as committed (one atomic update per ticket, so a writer of another version never leaves the instants of a
 * stale array): the product of the latest mark that has one, where the first product status began, and where the measured time ended (the last effective mark is
 * `CLOSED` or a discard).
 */
const DERIVED = [
  {
    $set: {
      productId: { $ifNull: [{ $last: { $map: { input: { $filter: { input: '$marks', cond: { $ne: ['$$this.productId', null] } } }, in: '$$this.productId' } } }, null] },
      measuredFrom: {
        $ifNull: [
          {
            $first: {
              $map: { input: { $filter: { input: EFFECTIVE, cond: { $and: [{ $eq: ['$$this.kind', 'STATUS'] }, { $ne: ['$$this.productId', null] }] } } }, in: '$$this.at' },
            },
          },
          null,
        ],
      },
      measuredUntil: {
        $let: {
          vars: { last: { $last: EFFECTIVE } },
          in: {
            $cond: [
              { $or: [{ $eq: ['$$last.kind', 'DISCARDED'] }, { $and: [{ $eq: ['$$last.kind', 'STATUS'] }, { $eq: ['$$last.statusCategory', 'CLOSED'] }] }] },
              '$$last.at',
              null,
            ],
          },
        },
      },
    },
  },
];

/**
 * ADR-0114 §1: seeds `ticket_status_facts` (the projection of `analytics`) from the outbox, which keeps every ticket event (ADR-0021): the one time the past is
 * read; afterwards the live handler feeds it. It writes the documents the handler writes, by the same rules: a mark per `(ticket, version)` in version order, the
 * category of a status the event does not carry from the product catalogs, the origin of a moved ticket, and an imported ticket excluded for good with no marks,
 * whatever the order of its events. A ticket with no status event gets no document (it reads as pending).
 *
 * Idempotent and safe beside the live handler: the row is created only if missing, a mark is pushed only where its version is not stored (and never on an
 * excluded ticket), and the derived fields are recomputed from the committed marks, so a rerun, an interrupted run started again, or an event the handler
 * projected first converges on the same document. Paged by ticket id, so it is bounded and restartable; no transaction (the marks are convergent).
 */
export const ticketStatusFactsBackfill = {
  id: '2026-11-16-001-ticket-status-facts-backfill',
  target: 'organization' as const,
  async up(db: MigrationDb, _context?: MigrationContext, page = PAGE): Promise<void> {
    const tickets = db.collection<TicketRow>(TICKETS);
    const outbox = db.collection<OutboxRow>(OUTBOX);
    const facts = db.collection(FACTS);
    const categories = categoriesOf(await db.collection<CatalogRow>(CATALOGS).find({}, { projection: { _id: 1, 'statuses.id': 1, 'statuses.category': 1 } }).toArray());
    let after: Binary | undefined;
    for (;;) {
      const filter = { tenantId: { $exists: true }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const rows = await tickets.find(filter as never, { projection: { _id: 1, tenantId: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) return;
      const events = await outbox
        .find({ aggregateType: TICKET_AGGREGATE, aggregateId: { $in: rows.map((row) => row._id) }, type: { $in: STATUS_EVENTS } } as never, {
          projection: { aggregateId: 1, aggregateVersion: 1, type: 1, occurredAt: 1, payload: 1 },
          sort: { aggregateId: 1, aggregateVersion: 1 },
        })
        .toArray();
      const byTicket = new Map<string, OutboxRow[]>();
      for (const event of events) byTicket.set(hexOf(event.aggregateId), [...(byTicket.get(hexOf(event.aggregateId)) ?? []), event]);
      const upserts: unknown[] = [];
      const writes: unknown[] = [];
      const derived: unknown[] = [];
      for (const row of rows) {
        const own = byTicket.get(hexOf(row._id));
        if (own === undefined) continue;
        const ticket = factsOf(own, categories);
        // The filter is the unique key alone, so a row another writer inserted first is retried by the server as an update of it.
        upserts.push({
          updateOne: {
            filter: { _id: row._id },
            update: { $setOnInsert: { tenantId: row.tenantId, productId: null, excluded: false, origin: null, marks: [], measuredFrom: null, measuredUntil: null } },
            upsert: true,
          },
        });
        if (ticket.excluded) {
          writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: { excluded: true, marks: [], productId: null, measuredFrom: null, measuredUntil: null } } } });
          continue;
        }
        for (const mark of ticket.marks) {
          writes.push({
            updateOne: {
              filter: { _id: row._id, excluded: false, 'marks.version': { $ne: mark.version } },
              update: { $push: { marks: { $each: [mark], $sort: { version: 1 } } } },
            },
          });
        }
        if (ticket.origin !== null) {
          writes.push({ updateOne: { filter: { _id: row._id, excluded: false, origin: null }, update: { $set: { origin: { kind: 'MOVE', ticketId: ticket.origin } } } } });
        }
        derived.push({ updateOne: { filter: { _id: row._id, excluded: false }, update: DERIVED } });
      }
      // In three steps because an unordered write has no order: the rows first, then the marks, then the instants of the marks as committed.
      for (const batch of [upserts, writes, derived]) if (batch.length > 0) await facts.bulkWrite(batch as never, { ordered: false });
      if (rows.length < page) return;
      after = rows[rows.length - 1]?._id;
    }
  },
} satisfies Migration;
