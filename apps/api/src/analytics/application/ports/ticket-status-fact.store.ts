import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReportEntryFilter } from './report-entry-filter.js';

/** What put the ticket into a state (ADR-0114 §1): a product status, the triage queue, or a discard. */
export type TicketStatusMarkKind = 'STATUS' | 'TRIAGE' | 'DISCARDED';

/**
 * One entry mark: an event put the ticket into a state at `at`, as the ticket's `version` (the event's `aggregateVersion`, which orders the marks). Instants and
 * ids only, never a duration or a status name (golden rule 7). `productId` and `statusId` are null for `TRIAGE` and `DISCARDED`; `statusCategory` is also null
 * for a status the products read port could not resolve. `final` is true only for a `MOVED` discard, which no restore ends.
 */
export interface TicketStatusMark {
  readonly version: number;
  readonly at: Date;
  readonly kind: TicketStatusMarkKind;
  readonly productId: string | null;
  readonly statusId: string | null;
  readonly statusCategory: StatusCategory | null;
  readonly final: boolean;
}

/** The ticket a moved ticket came from (`ticket-opened` with `originKind` `MOVE`). */
export interface TicketStatusOrigin {
  readonly ticketId: string;
}

/** ADR-0116 §15: the group and the alias a ticket entered through (`ticket-opened`), ids only, never the alias label. */
export interface TicketStatusEntry {
  readonly groupId: string;
  readonly aliasId: string;
}

/** One row of `ticket_status_facts`: a ticket and every mark that arrived, in version order, with the two instants the report index stores. */
export interface TicketStatusFact {
  readonly ticketId: string;
  /** The product of the latest mark that has one. */
  readonly productId: string | null;
  /** `ticket-imported` was seen: the ticket has no marks, ever (decisions 1 and 7). */
  readonly excluded: boolean;
  readonly origin: TicketStatusOrigin | null;
  /** The entry of the ticket (ADR-0116 §15); null without one, and on rows stored before groups. */
  readonly groupId: string | null;
  readonly aliasId: string | null;
  readonly marks: readonly TicketStatusMark[];
  /** The entry of the first product status; null while the ticket has none. */
  readonly measuredFrom: Date | null;
  /** The instant the measured time ended (the last mark is `CLOSED` or a discard); null while it runs. */
  readonly measuredUntil: Date | null;
}

/** What the report reads of a fact: the marks and the product they are measured in. */
export type TicketStatusMeasuredFact = Pick<TicketStatusFact, 'ticketId' | 'productId' | 'marks'>;

/**
 * ADR-0114: the status projection of `analytics`, one row per ticket, in the tenant of the context (ADR-0030). Fed by the ticketing events, which arrive at least
 * once and in any order: a mark is kept once per version and intervals are derived from the marks at read time (`statusIntervalsOf`), so a redelivery or a
 * reordering converges on the same row. Writes join the ambient transaction (the inbox's of the projection handler).
 */
export interface TicketStatusFactStore {
  /**
   * Adds the mark when the ticket has none at its version and is not excluded; otherwise nothing changes. `origin` is kept from the first call that carries one.
   */
  recordMark(ticketId: string, mark: TicketStatusMark, origin?: TicketStatusOrigin | null): Promise<void>;
  /** Records the group and the alias the ticket entered through; the first entry recorded is kept (it never changes once the ticket is opened). */
  recordEntry(ticketId: string, entry: TicketStatusEntry): Promise<void>;
  /** Excludes the ticket for good and removes every mark it holds: later marks are ignored. */
  markImported(ticketId: string): Promise<void>;
  /** `None` when no event of the ticket has been projected. */
  factOf(ticketId: string): Promise<Option<TicketStatusFact>>;
  /**
   * The facts of the product's tickets whose measured time may overlap `[from, to)`: not excluded, first measured before `to`, and not ended before `from`. At most
   * `limit` facts of the filter (ADR-0116 §15): a caller that must know whether there are more asks one beyond its cap. A product that is not an id answers nothing.
   */
  streamMeasuredBetween(productId: string, from: Date, to: Date, limit: number, filter?: ReportEntryFilter): AsyncIterable<TicketStatusMeasuredFact>;
  /**
   * The ones of `streamMeasuredBetween` in which something could happen in `[from, to)` (ADR-0164 §5): without the tickets that were already SOLVED or CLOSED when it
   * started and had no change in it. A SOLVED ticket is measured until it is closed, which may be never, so those add up for as long as the product lives.
   */
  streamActiveBetween(productId: string, from: Date, to: Date, limit: number): AsyncIterable<TicketStatusMeasuredFact>;
}
