import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written, never imported from code that may change. */
const MESSAGES = 'messages';
const TICKETS = 'tickets';
const PAGE = 500;
const TASKS = 'scheduled_tasks';
const FOLLOW_UP = 'ticketing.restamp-message-products';
const HOUR_MS = 3_600_000;
/** The follow-up's first run, an hour from now, and its last, a day from now (`RESTAMP_EVERY_MS`, `RESTAMP_FOR_MS`). */
const FIRST_RUN_MS = HOUR_MS;
const LAST_RUN_MS = 24 * HOUR_MS;

interface MessageRow {
  _id: unknown;
  tenantId: unknown;
  ticketId: unknown;
}

interface TicketRow {
  _id: unknown;
  tenantId: unknown;
  productId: unknown;
}

/** The key of a ticket within its location: its organization and its id (BSON values compared by their bytes). */
const keyOf = (tenantId: unknown, ticketId: unknown): string => `${String(JSON.stringify(tenantId))}/${String(JSON.stringify(ticketId))}`;

/**
 * ADR-0104 §6: a message carries the product of its ticket (`productId`), so that a search restricted to some products (the MCP's) filters its candidates in the
 * query itself, in both text engines. The messages stored before it get the product their ticket has now. A message of a ticket in triage (no product), of a
 * ticket that is gone, or whose ticket belongs to another organization, keeps no field: the search reads it as unknown and never matches it (fail closed). The
 * classification of a triage ticket, and every new message, set it from then on (the repositories).
 *
 * Batched by `_id` pages of `PAGE` messages without the field, each with ONE read of their tickets (`$in`, by `_id`) and one unordered `bulkWrite`: never a rewrite
 * of the collection in one statement. Idempotent and resumable: it reads and writes only messages without the field, and each write is conditional on its
 * absence, so a rerun, a crash in between, or a message the new code stamped meanwhile keeps what it has. The panel's search never reads the field, so search
 * keeps working while this runs. It writes no text and logs nothing.
 *
 * During a rolling update a replica of the previous version still writes messages without the field after this ran, and nothing would stamp them: so it also
 * schedules, for each organization of the location, the same stamping again (`ticketing.restamp-message-products`, dedupe key per organization), hourly for a
 * day, as the scheduler writes a task. The upsert on the dedupe key never adds a second task where one is active; one inserted by another writer at the same
 * moment (a duplicate key on the unique index) counts as scheduled.
 */
export const messageProductId = {
  id: '2026-11-26-001-message-product-id',
  target: 'organization',
  // The page size, for its tests, comes after the runner's context.
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const messages = db.collection<MessageRow>(MESSAGES);
    const tickets = db.collection<TicketRow>(TICKETS);
    let after: unknown;
    for (;;) {
      const filter = { productId: { $exists: false }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const rows = await messages.find(filter as never, { projection: { _id: 1, tenantId: 1, ticketId: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?._id;
      const ticketIds = [...new Map(rows.map((row) => [JSON.stringify(row.ticketId), row.ticketId])).values()];
      const owners = await tickets.find({ _id: { $in: ticketIds } } as never, { projection: { _id: 1, tenantId: 1, productId: 1 } }).toArray();
      const productOf = new Map(owners.filter((ticket) => ticket.productId !== null && ticket.productId !== undefined).map((ticket) => [keyOf(ticket.tenantId, ticket._id), ticket.productId]));
      const writes = rows.flatMap((row) => {
        const productId = productOf.get(keyOf(row.tenantId, row.ticketId));
        return productId === undefined ? [] : [{ updateOne: { filter: { _id: row._id, productId: { $exists: false } } as never, update: { $set: { productId } } } }];
      });
      if (writes.length > 0) await messages.bulkWrite(writes, { ordered: false });
      if (rows.length < page) break;
    }
    await scheduleFollowUps(db, context?.tenantIds ?? []);
  },
} satisfies Migration;

async function scheduleFollowUps(db: MigrationDb, tenantIds: readonly unknown[]): Promise<void> {
  const ids = new UuidV7IdGenerator();
  for (const tenantId of tenantIds) {
    const now = new Date();
    const runAt = new Date(now.getTime() + FIRST_RUN_MS);
    const until = new Date(now.getTime() + LAST_RUN_MS);
    await scheduledOnce(() =>
      db.collection(TASKS).updateOne(
        { tenantId, dedupeKey: FOLLOW_UP },
        {
          $setOnInsert: {
            _id: toBinary(ids.next()),
            type: FOLLOW_UP,
            payload: { until: until.toISOString() },
            runAt,
            status: 'PENDING',
            attempts: 0,
            claimedBy: null,
            leaseUntil: null,
            lastError: null,
            createdAt: now,
            finishedAt: null,
          },
        },
        { upsert: true },
      ),
    );
  }
}

const isDuplicateKey = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/** An upsert that lost a race with another writer of the same active task (the scheduler) hits the unique dedupe index: that task is the follow-up. */
async function scheduledOnce(upsert: () => Promise<unknown>): Promise<void> {
  try {
    await upsert();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}
