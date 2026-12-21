import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import { isOpenEscalationState, levelSlaBreachAtOf } from '../../../../escalations/domain/escalation.js';
import { toAggregate } from '../../../../escalations/infrastructure/persistence/escalation.mapper.js';
import type { EscalationDoc } from '../../../../escalations/infrastructure/persistence/escalation.schema.js';
import { levelAtRiskAtOf } from '../../../../escalations/domain/level-sla.js';
import { calendarOf } from '../../../../products/domain/product-sla.js';
import type { ProductSlaSettings } from '../../../../products/domain/product-sla.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and words as they were when it was written. */
const ESCALATIONS = 'escalations';
const TICKETS = 'tickets';
const PRODUCTS = 'products';
/** The rank of a priority in the ticket lists, URGENT first (what the copy of the first ticket stores). */
const PRIORITY_RANK: Readonly<Record<string, number>> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
const BATCH = 200;
const TASKS = 'scheduled_tasks';
const FOLLOW_UP = 'escalations.repair-queue-order';
const HOUR_MS = 3_600_000;
/** The follow-up's first run, an hour from now, and its last, a day from now. */
const FIRST_RUN_MS = HOUR_MS;
const LAST_RUN_MS = 24 * HOUR_MS;

/** The calendars of the products, read once each: `null` for a product that has no readable one (its clocks then have no at-risk instant). */
type Calendars = Map<string, ReturnType<typeof calendarOf> | null>;

/**
 * ADR-0161 §8, §9, §10: fills, on every escalation already stored (open and closed, of every tenant of the location), the fields the new filters and orders read:
 * `levelSlaBreachAt` and `levelSlaAtRiskAt` (computed by the aggregate's own functions over the stored clocks, with the working calendar of the escalation's
 * product: the same arithmetic the application uses, none reimplemented here) and `firstTicket` (the priority rank, subject and version of `ticketIds[0]`, read
 * from its ticket, only one of the escalation's own organization). By batches in `_id` order. Idempotent and safe after a crash: the instants are only written on the version they were computed from (a save in between
 * keeps its own), and the copy only where it is absent, of another ticket or of an older version. Never touches `version` or any other field. An instant it cannot compute from what is stored
 * (clocks or settings it cannot read) stays `null`, and a row whose ticket is gone keeps no copy: neither fails the migration. A store that does not answer does: the
 * migration runs again at the next start, and what it already wrote is kept.
 *
 * During a rolling update a replica of the previous version still opens, moves and closes escalations after this ran, without these fields: so it also schedules, for each organization of the location,
 * a repair (`escalations.repair-queue-order`, dedupe key per organization), hourly for a day, as the scheduler writes a task. It covers, too, a row that a save in between made this skip.
 */
export const escalationQueueOrder: Migration = {
  id: '2026-12-21-001-escalation-queue-order',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext): Promise<void> {
    const calendars: Calendars = new Map();
    let after: unknown;
    for (;;) {
      const docs = await db
        .collection<EscalationDoc>(ESCALATIONS)
        .find(after === undefined ? {} : { _id: { $gt: after } } as never)
        .sort({ _id: 1 })
        .limit(BATCH)
        .toArray();
      if (docs.length === 0) break;
      await fill(db, docs, calendars);
      after = docs.at(-1)?._id;
      if (docs.length < BATCH) break;
    }
    await scheduleFollowUps(db, context?.tenantIds ?? []);
  },
};

/** One active repair per organization: the upsert on the dedupe key adds none where one is, and one written by the scheduler at the same moment (a duplicate key) counts as scheduled. */
async function scheduleFollowUps(db: MigrationDb, tenantIds: readonly unknown[]): Promise<void> {
  const ids = new UuidV7IdGenerator();
  for (const tenantId of tenantIds) {
    const now = new Date();
    const task = {
      _id: toBinary(ids.next()),
      type: FOLLOW_UP,
      payload: { until: new Date(now.getTime() + LAST_RUN_MS).toISOString() },
      runAt: new Date(now.getTime() + FIRST_RUN_MS),
      status: 'PENDING',
      attempts: 0,
      claimedBy: null,
      leaseUntil: null,
      lastError: null,
      createdAt: now,
      finishedAt: null,
    };
    try {
      await db.collection(TASKS).updateOne({ tenantId, dedupeKey: FOLLOW_UP }, { $setOnInsert: task }, { upsert: true });
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== 11000) throw error;
    }
  }
}

async function calendarOfProduct(db: MigrationDb, productId: Binary, calendars: Calendars): Promise<ReturnType<typeof calendarOf> | null> {
  const key = productId.toString('hex');
  const known = calendars.get(key);
  if (known !== undefined) return known;
  const product = await db.collection<{ sla?: ProductSlaSettings | null }>(PRODUCTS).findOne({ _id: productId }, { projection: { sla: 1 } });
  let calendar: ReturnType<typeof calendarOf> | null;
  try {
    calendar = product?.sla === null || product?.sla === undefined ? null : calendarOf(product.sla);
  } catch {
    calendar = null; // stored settings that are not valid: no calendar, no at-risk instant
  }
  calendars.set(key, calendar);
  return calendar;
}

/** What the aggregate's functions compute from stored clocks or settings they may not be able to read: `null` then. */
function orNull<T>(compute: () => T | null): T | null {
  try {
    return compute();
  } catch {
    return null;
  }
}

async function fill(db: MigrationDb, docs: EscalationDoc[], calendars: Calendars): Promise<void> {
  const firsts = docs.flatMap((doc) => (doc.ticketIds[0] === undefined ? [] : [doc.ticketIds[0]]));
  const tickets = new Map(
    (await db.collection(TICKETS).find({ _id: { $in: firsts } } as never, { projection: { tenantId: 1, version: 1, priority: 1, 'pii.subject': 1 } }).toArray()).map((ticket) => [(ticket._id as unknown as Binary).toString('hex'), ticket] as const),
  );
  const writes = [];
  for (const doc of docs) {
    const snapshot = orNull(() => toAggregate(doc).toSnapshot());
    const breachAt = snapshot === null ? null : orNull(() => levelSlaBreachAtOf(snapshot));
    const sla = snapshot?.legs.at(-1)?.sla ?? null;
    let atRiskAt: Date | null = null;
    if (snapshot !== null && sla !== null && isOpenEscalationState(snapshot.state) && !snapshot.levelSlaSuspended) {
      const calendar = await calendarOfProduct(db, doc.productId, calendars); // outside `orNull`: a store that does not answer fails the migration
      if (calendar !== null) atRiskAt = orNull(() => levelAtRiskAtOf(sla, calendar));
    }
    writes.push({ updateOne: { filter: { _id: doc._id, version: doc.version }, update: { $set: { levelSlaBreachAt: breachAt, levelSlaAtRiskAt: atRiskAt } } } });
    const first = doc.ticketIds[0];
    const found = first === undefined ? undefined : tickets.get(first.toString('hex'));
    const ticket = (found?.tenantId as Binary | undefined)?.toString('hex') === doc.tenantId.toString('hex') ? found : undefined;
    if (first !== undefined && ticket !== undefined && typeof ticket.version === 'number' && PRIORITY_RANK[String(ticket.priority)] !== undefined) {
      const subject = (ticket as { pii?: { subject?: unknown } }).pii?.subject;
      writes.push({
        updateOne: {
          filter: { _id: doc._id, $or: [{ firstTicket: { $exists: false } }, { 'firstTicket.ticketId': { $ne: first } }, { 'firstTicket.version': { $lt: ticket.version } }] },
          update: { $set: { firstTicket: { ticketId: first, version: ticket.version, priorityRank: PRIORITY_RANK[String(ticket.priority)], pii: { subject: typeof subject === 'string' && subject !== '' ? subject : null } } } },
        },
      });
    }
  }
  if (writes.length > 0) await db.collection(ESCALATIONS).bulkWrite(writes, { ordered: false });
}
