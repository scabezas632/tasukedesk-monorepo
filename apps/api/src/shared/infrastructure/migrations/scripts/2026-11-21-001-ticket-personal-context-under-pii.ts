import type { mongo } from 'mongoose';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and words as they were when it was written, never imported from code that may change. */
const COLLECTION = 'tickets';
const TEXT = 'TEXT';
const PAGE = 500;

interface ValueRow {
  fieldId: unknown;
  type?: string | null;
  value?: unknown;
  label?: unknown;
  [member: string]: unknown;
}

interface TextRow {
  fieldId: unknown;
  value: unknown;
  label?: unknown;
}

interface TicketRow {
  _id: unknown;
  pii?: Record<string, unknown> & { systemContext?: unknown; customFieldTexts?: TextRow[] };
  systemContext?: unknown;
  customFields?: ValueRow[];
}

/** One key per id, whatever the driver hands back (a BSON UUID). */
const keyOf = (id: unknown): string => (typeof id === 'object' && id !== null && 'toString' in id ? (id as { toString(encoding: string): string }).toString('hex') : String(id));

/** The tickets with something to move: a context or a TEXT text outside `pii`, or values or a context with no `pii.customFieldTexts` yet. */
const PENDING = {
  $or: [
    { systemContext: { $type: 'object' } },
    { customFields: { $elemMatch: { type: TEXT, value: { $exists: true } } } },
    { 'pii.customFieldTexts': { $exists: false }, $or: [{ systemContext: { $exists: true } }, { customFields: { $exists: true } }] },
  ],
};

/** The new `pii`, `customFields` and `systemContext` of one ticket. A context or a text outside `pii` is the latest written (an older pod writes there). */
function movedOf(ticket: TicketRow): mongo.Document {
  const pii = ticket.pii ?? {};
  const kept = new Map((pii.customFieldTexts ?? []).map((text) => [keyOf(text.fieldId), text]));
  const texts: TextRow[] = [];
  const customFields = (ticket.customFields ?? []).map((entry) => {
    if (entry.type !== TEXT) return entry; // structured values (and the untyped ones of before phase 3, never released) stay where the filter reads them
    const { value, label, ...rest } = entry;
    const text = value === undefined ? kept.get(keyOf(entry.fieldId)) : { fieldId: entry.fieldId, value, ...(label === undefined || label === null ? {} : { label }) };
    if (text !== undefined) texts.push(text);
    return rest;
  });
  const systemContext = typeof ticket.systemContext === 'object' && ticket.systemContext !== null ? ticket.systemContext : (pii.systemContext ?? null);
  return {
    pii: { ...pii, systemContext, customFieldTexts: texts },
    systemContext: null,
    ...(ticket.customFields === undefined ? {} : { customFields }),
  };
}

/**
 * ADR-0118 §3, §8 and ADR-0021 (Fase 4): the system context of a ticket (its source page, browser, system, viewport, language and widget version) and the free text
 * of a TEXT value (any fill) can identify a person, so they move under the ticket's `pii`, where the anonymizer will clear them with the subject and the excerpt:
 * `pii.systemContext`, and `pii.customFieldTexts` (`{ fieldId, value, label? }` in the order of the values). Each entry of `customFields` keeps its place, id, key,
 * type, fill and trust; the structured values (options, numbers, dates, checkboxes, CONTEXT ones included) stay, read by the filter and its index. A value of before
 * phase 3 has no type (it cannot be told from a DATE) and stays: phase 2 was never released. The aggregate's `version` is not bumped: the ticket reads the same.
 * Idempotent: a ticket already moved matches nothing; one an older pod wrote over it again (both outside) is moved again, its texts the latest.
 */
export const ticketPersonalContextUnderPii: Migration = {
  id: '2026-11-21-001-ticket-personal-context-under-pii',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const tickets = db.collection<TicketRow>(COLLECTION);
    const cursor = tickets.find(PENDING, { projection: { _id: 1, pii: 1, systemContext: 1, customFields: 1 } }).sort({ _id: 1 });
    let batch: mongo.AnyBulkWriteOperation<TicketRow>[] = [];
    for await (const ticket of cursor) {
      batch.push({ updateOne: { filter: { _id: ticket._id }, update: { $set: movedOf(ticket) } } });
      if (batch.length === PAGE) {
        await tickets.bulkWrite(batch, { ordered: false });
        batch = [];
      }
    }
    if (batch.length > 0) await tickets.bulkWrite(batch, { ordered: false });
  },
};
