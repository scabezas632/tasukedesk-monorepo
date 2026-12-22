import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some, type Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type {
  TicketStatusEntry,
  TicketStatusFact,
  TicketStatusFactStore,
  TicketStatusMark,
  TicketStatusMarkKind,
  TicketStatusMeasuredFact,
  TicketStatusOrigin,
} from '../../application/ports/ticket-status-fact.store.js';
import type { ReportEntryFilter } from '../../application/ports/report-entry-filter.js';
import { measuredBoundsOf } from '../../application/ticket-status-intervals.js';
import type { TicketStatusFactDoc, TicketStatusMarkDoc } from './ticket-status-fact.schema.js';

/** How many times the derived instants are recomputed when another writer changed the marks in between; each retry means another writer made progress. */
const MAX_REFRESH_ATTEMPTS = 10;

const optionalId = (id: string | null): Binary | null => (id === null ? null : toBinary(id));
const optionalText = (value: Binary | null | undefined): string | null => (value === null || value === undefined ? null : fromBinary(value));

const toMarkDoc = (mark: TicketStatusMark): TicketStatusMarkDoc => ({
  version: mark.version,
  at: mark.at,
  kind: mark.kind,
  productId: optionalId(mark.productId),
  statusId: optionalId(mark.statusId),
  statusCategory: mark.statusCategory,
  final: mark.final,
});

const toMark = (doc: TicketStatusMarkDoc): TicketStatusMark => ({
  version: doc.version,
  at: new Date(doc.at),
  kind: doc.kind as TicketStatusMarkKind,
  productId: optionalText(doc.productId),
  statusId: optionalText(doc.statusId),
  statusCategory: (doc.statusCategory ?? null) as StatusCategory | null,
  final: doc.final,
});

const toFact = (doc: TicketStatusFactDoc): TicketStatusFact => ({
  ticketId: fromBinary(doc._id),
  productId: optionalText(doc.productId),
  excluded: doc.excluded,
  origin: doc.origin === null || doc.origin === undefined ? null : { ticketId: fromBinary(doc.origin.ticketId) },
  groupId: optionalText(doc.groupId),
  aliasId: optionalText(doc.aliasId),
  marks: doc.marks.map(toMark),
  measuredFrom: doc.measuredFrom === null ? null : new Date(doc.measuredFrom),
  measuredUntil: doc.measuredUntil === null ? null : new Date(doc.measuredUntil),
});

/**
 * The tickets of a product that may have been measured in `[from, to)`, in the store's filter (the tenant is added by the chokepoint): first measured before `to`,
 * and not ended before `from`. `excluded: false` is what makes the partial `tenantId + productId + measuredFrom` index usable (ADR-0114 §4).
 */
export const measuredBetweenFilter = (productId: string, from: Date, to: Date, filter: ReportEntryFilter = {}): Record<string, unknown> => ({
  productId: toBinary(productId),
  excluded: false,
  measuredFrom: { $lt: to },
  $or: [{ measuredUntil: null }, { measuredUntil: { $gte: from } }],
  // ADR-0116 §15: narrows what the index finds; a row stored before groups has neither field and never matches. The ids are canonical (the caller checked them).
  ...(filter.groupId === undefined ? {} : { groupId: toBinary(filter.groupId) }),
  ...(filter.aliasId === undefined ? {} : { aliasId: toBinary(filter.aliasId) }),
});

const RESOLVED_CATEGORIES: readonly string[] = [StatusCategory.SOLVED, StatusCategory.CLOSED];

/**
 * `measuredBetweenFilter` without the tickets at rest: the last mark before `from` left them SOLVED or CLOSED and there is no other before `to`. The marks are stored
 * in the order of their version, so the last one before `from` is the status the period starts with.
 */
export const activeBetweenFilter = (productId: string, from: Date, to: Date): Record<string, unknown> => ({
  ...measuredBetweenFilter(productId, from, to),
  $and: [
    {
      $or: [
        { marks: { $elemMatch: { at: { $gte: from, $lt: to } } } },
        {
          $expr: {
            $let: {
              vars: { last: { $last: { $filter: { input: '$marks', as: 'mark', cond: { $lt: ['$$mark.at', from] } } } } },
              in: { $not: [{ $in: ['$$last.statusCategory', RESOLVED_CATEGORIES] }] },
            },
          },
        },
      ],
    },
  ],
});

/** The filter with canonical ids, or undefined when one of them is not an id (it matches nothing). */
const canonicalFilter = (filter: ReportEntryFilter): ReportEntryFilter | undefined => {
  const groupId = filter.groupId === undefined ? undefined : canonicalUuid(filter.groupId);
  const aliasId = filter.aliasId === undefined ? undefined : canonicalUuid(filter.aliasId);
  if ((filter.groupId !== undefined && groupId === undefined) || (filter.aliasId !== undefined && aliasId === undefined)) return undefined;
  return { ...(groupId === undefined ? {} : { groupId }), ...(aliasId === undefined ? {} : { aliasId }) };
};

const isDuplicateKey = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

const sameInstant = (a: Date | null, b: Date | null): boolean => (a === null || b === null ? a === b : a.getTime() === b.getTime());

/**
 * `ticket_status_facts` (ADR-0114 §1). Every write is keyed by the ticket id, and a mark by its version, so a redelivered or reordered event converges on the same
 * row. A mark is added by one atomic `$push` guarded by `'marks.version': { $ne }` and `excluded: false`, so concurrent duplicates and an import racing a mark are
 * no-ops; the derived instants are then recomputed from the committed marks and written only if the marks did not change in between (compare-and-set on the
 * number of marks, which only grows), so two writers of different versions never leave the instants of a stale array.
 */
export class MongoTicketStatusFactStore implements TicketStatusFactStore {
  constructor(private readonly facts: TenantScopedCollection<TicketStatusFactDoc>) {}

  async recordMark(ticketId: string, mark: TicketStatusMark, origin: TicketStatusOrigin | null = null): Promise<void> {
    const _id = toBinary(ticketId);
    // The row first, so any event may be the first to arrive...
    await this.ensureRow(_id);
    // ...then the mark, once per version, kept in version order, and never on an excluded ticket...
    await this.facts.updateOne(
      { _id, excluded: false, 'marks.version': { $ne: mark.version } },
      { $push: { marks: { $each: [toMarkDoc(mark)], $sort: { version: 1 } } } },
    );
    // ...the origin of the first call that carries one...
    if (origin !== null) await this.facts.updateOne({ _id, excluded: false, origin: null }, { $set: { origin: { kind: 'MOVE', ticketId: toBinary(origin.ticketId) } } });
    // ...and the instants of the index, also when the mark was already there: a redelivery repairs a write that stopped halfway.
    await this.refreshDerived(_id);
  }

  /**
   * Inserts the empty row if there is none. Two events of a new ticket upserting at once may both try to insert it: the server only retries that for a filter
   * that is the unique key alone, and the tenant is part of this one, so the loser gets a duplicate key. The row is there then, which is all this wants.
   */
  private async ensureRow(_id: Binary): Promise<void> {
    try {
      await this.facts.updateOne({ _id }, { $setOnInsert: { productId: null, excluded: false, origin: null, marks: [], measuredFrom: null, measuredUntil: null } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  async recordEntry(ticketId: string, entry: TicketStatusEntry): Promise<void> {
    const _id = toBinary(ticketId);
    await this.ensureRow(_id);
    // The row is created without the entry fields (as the backfill of ADR-0114 writes it), so `groupId: null` matches a row without one: the first entry wins.
    await this.facts.updateOne({ _id, groupId: null }, { $set: { groupId: toBinary(entry.groupId), aliasId: toBinary(entry.aliasId) } });
  }

  async markImported(ticketId: string): Promise<void> {
    const _id = toBinary(ticketId);
    await this.ensureRow(_id);
    await this.facts.updateOne({ _id }, { $set: { excluded: true, marks: [], productId: null, measuredFrom: null, measuredUntil: null } });
  }

  async factOf(ticketId: string): Promise<Option<TicketStatusFact>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.facts.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toFact(doc));
  }

  async *streamMeasuredBetween(productId: string, from: Date, to: Date, limit: number, filter: ReportEntryFilter = {}): AsyncIterable<TicketStatusMeasuredFact> {
    const product = canonicalUuid(productId);
    const entry = canonicalFilter(filter);
    if (product === undefined || entry === undefined || limit < 1) return;
    // The index order is the sort, so the cap needs no in-memory sort; only the marks and the product travel (the report reads nothing else).
    const docs = await this.facts.driver.find(measuredBetweenFilter(product, from, to, entry), { projection: { marks: 1, productId: 1 }, sort: { measuredFrom: 1 }, limit });
    for (const doc of docs) yield { ticketId: fromBinary(doc._id), productId: optionalText(doc.productId), marks: doc.marks.map(toMark) };
  }

  async *streamActiveBetween(productId: string, from: Date, to: Date, limit: number): AsyncIterable<TicketStatusMeasuredFact> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return;
    const docs = await this.facts.driver.find(activeBetweenFilter(product, from, to), { projection: { marks: 1, productId: 1 }, sort: { measuredFrom: 1 }, limit });
    for (const doc of docs) yield { ticketId: fromBinary(doc._id), productId: optionalText(doc.productId), marks: doc.marks.map(toMark) };
  }

  /** Writes `productId`, `measuredFrom` and `measuredUntil` of the marks as committed, unless a writer changed the marks since they were read (then reads again). */
  private async refreshDerived(_id: Binary): Promise<void> {
    for (let attempt = 0; attempt < MAX_REFRESH_ATTEMPTS; attempt += 1) {
      const doc = await this.facts.findOne({ _id });
      if (doc === null) return;
      const fact = toFact(doc);
      const marks = fact.marks;
      const bounds = measuredBoundsOf(marks);
      const productId = marks.findLast((mark) => mark.productId !== null)?.productId ?? null;
      if (productId === fact.productId && sameInstant(bounds.measuredFrom, fact.measuredFrom) && sameInstant(bounds.measuredUntil, fact.measuredUntil)) return;
      const { matchedCount } = await this.facts.updateOne(
        { _id, excluded: fact.excluded, marks: { $size: doc.marks.length } },
        { $set: { productId: optionalId(productId), measuredFrom: bounds.measuredFrom, measuredUntil: bounds.measuredUntil } },
      );
      if (matchedCount > 0) return;
    }
    throw new Error('The status projection of a ticket kept changing while its instants were derived');
  }
}
