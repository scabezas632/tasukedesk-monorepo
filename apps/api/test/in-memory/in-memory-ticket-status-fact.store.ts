import type { ReportEntryFilter } from '../../src/analytics/application/ports/report-entry-filter.js';
import type {
  TicketStatusEntry,
  TicketStatusFact,
  TicketStatusFactStore,
  TicketStatusMark,
  TicketStatusMeasuredFact,
  TicketStatusOrigin,
} from '../../src/analytics/application/ports/ticket-status-fact.store.js';
import { measuredBoundsOf } from '../../src/analytics/application/ticket-status-intervals.js';
import { None, Some, type Option } from '../../src/shared/kernel/result.js';
import { StatusCategory } from '../../src/shared/kernel/status-category.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const emptyFact = (ticketId: string): TicketStatusFact => ({
  ticketId,
  productId: null,
  excluded: false,
  origin: null,
  groupId: null,
  aliasId: null,
  marks: [],
  measuredFrom: null,
  measuredUntil: null,
});

/** ADR-0116 §15: the fact entered through the filter's group and/or alias; an id that is not canonical matches nothing. */
const matches = (fact: TicketStatusFact, filter: ReportEntryFilter): boolean =>
  (filter.groupId === undefined || (canonicalUuid(filter.groupId) !== undefined && fact.groupId === canonicalUuid(filter.groupId))) &&
  (filter.aliasId === undefined || (canonicalUuid(filter.aliasId) !== undefined && fact.aliasId === canonicalUuid(filter.aliasId)));

/** The fact with its derived fields recomputed from the marks: the product of the latest mark that has one and the two measured instants. */
const withMarks = (fact: TicketStatusFact, marks: readonly TicketStatusMark[]): TicketStatusFact => ({
  ...fact,
  marks,
  productId: marks.findLast((mark) => mark.productId !== null)?.productId ?? null,
  ...measuredBoundsOf(marks),
});

/** Same contract as `MongoTicketStatusFactStore`: one row per ticket, per tenant, a mark once per version, nothing kept for an excluded ticket. */
export class InMemoryTicketStatusFactStore implements TicketStatusFactStore {
  private readonly rows = new TenantRows<TicketStatusFact>();

  /** What the projection wrote, for a test to read. */
  get facts(): readonly TicketStatusFact[] {
    return this.rows.values();
  }

  recordMark(ticketId: string, mark: TicketStatusMark, origin: TicketStatusOrigin | null = null): Promise<void> {
    const fact = this.rows.get(ticketId) ?? emptyFact(ticketId);
    if (fact.excluded) return Promise.resolve();
    const known = fact.marks.some((stored) => stored.version === mark.version);
    const marks = known ? fact.marks : [...fact.marks, { ...mark }].sort((a, b) => a.version - b.version);
    this.rows.set(ticketId, withMarks({ ...fact, origin: fact.origin ?? (origin === null ? null : { ...origin }) }, marks));
    return Promise.resolve();
  }

  recordEntry(ticketId: string, entry: TicketStatusEntry): Promise<void> {
    const fact = this.rows.get(ticketId) ?? emptyFact(ticketId);
    this.rows.set(ticketId, fact.groupId === null ? { ...fact, groupId: entry.groupId, aliasId: entry.aliasId } : fact);
    return Promise.resolve();
  }

  markImported(ticketId: string): Promise<void> {
    this.rows.set(ticketId, withMarks({ ...(this.rows.get(ticketId) ?? emptyFact(ticketId)), excluded: true }, []));
    return Promise.resolve();
  }

  factOf(ticketId: string): Promise<Option<TicketStatusFact>> {
    const fact = this.rows.get(ticketId);
    return Promise.resolve(fact === undefined ? None : Some(fact));
  }

  async *streamMeasuredBetween(productId: string, from: Date, to: Date, limit: number, filter: ReportEntryFilter = {}): AsyncIterable<TicketStatusMeasuredFact> {
    await Promise.resolve();
    const product = canonicalUuid(productId);
    if (product === undefined) return;
    const matching = this.rows
      .values()
      .filter((fact) => !fact.excluded && fact.productId === product && fact.measuredFrom !== null && fact.measuredFrom < to && (fact.measuredUntil === null || fact.measuredUntil >= from) && matches(fact, filter))
      .sort((a, b) => (a.ticketId < b.ticketId ? -1 : a.ticketId > b.ticketId ? 1 : 0));
    for (const fact of matching.slice(0, limit)) yield { ticketId: fact.ticketId, productId: fact.productId, marks: fact.marks };
  }

  async *streamActiveBetween(productId: string, from: Date, to: Date, limit: number): AsyncIterable<TicketStatusMeasuredFact> {
    let left = limit;
    for await (const fact of this.streamMeasuredBetween(productId, from, to, Number.MAX_SAFE_INTEGER)) {
      const startsWith = fact.marks.findLast((mark) => mark.at < from)?.statusCategory;
      const atRest = startsWith === StatusCategory.SOLVED || startsWith === StatusCategory.CLOSED;
      if (atRest && !fact.marks.some((mark) => mark.at >= from && mark.at < to)) continue;
      if (left <= 0) return;
      left -= 1;
      yield fact;
    }
  }
}
