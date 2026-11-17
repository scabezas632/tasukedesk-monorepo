import type {
  TicketStatusFact,
  TicketStatusFactStore,
  TicketStatusMark,
  TicketStatusMeasuredFact,
  TicketStatusOrigin,
} from '../../src/analytics/application/ports/ticket-status-fact.store.js';
import { measuredBoundsOf } from '../../src/analytics/application/ticket-status-intervals.js';
import { None, Some, type Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const emptyFact = (ticketId: string): TicketStatusFact => ({ ticketId, productId: null, excluded: false, origin: null, marks: [], measuredFrom: null, measuredUntil: null });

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

  markImported(ticketId: string): Promise<void> {
    this.rows.set(ticketId, withMarks({ ...(this.rows.get(ticketId) ?? emptyFact(ticketId)), excluded: true }, []));
    return Promise.resolve();
  }

  factOf(ticketId: string): Promise<Option<TicketStatusFact>> {
    const fact = this.rows.get(ticketId);
    return Promise.resolve(fact === undefined ? None : Some(fact));
  }

  async *streamMeasuredBetween(productId: string, from: Date, to: Date, limit: number): AsyncIterable<TicketStatusMeasuredFact> {
    await Promise.resolve();
    const product = canonicalUuid(productId);
    if (product === undefined) return;
    const matching = this.rows
      .values()
      .filter((fact) => !fact.excluded && fact.productId === product && fact.measuredFrom !== null && fact.measuredFrom < to && (fact.measuredUntil === null || fact.measuredUntil >= from))
      .sort((a, b) => (a.ticketId < b.ticketId ? -1 : a.ticketId > b.ticketId ? 1 : 0));
    for (const fact of matching.slice(0, limit)) yield { ticketId: fact.ticketId, productId: fact.productId, marks: fact.marks };
  }
}
