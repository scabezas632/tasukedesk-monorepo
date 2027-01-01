import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/** A stored SLA clock, or null without one or while the SLA of the ticket is suspended. */
export interface ReportSlaClock {
  readonly breachedAt: Date | null;
  readonly metAt: Date | null;
  /** Null while the clock does not run. */
  readonly dueAt: Date | null;
}

/** A chosen option of a custom field, with the name it had when it was chosen: the options a product signs are in no catalog (ADR-0118 §7). */
export interface ReportOption {
  readonly value: string;
  readonly label: string | null;
}

/** What a report reads of a ticket as it is now (ADR-0192 §3): ids, closed sets and instants. Never its content, nor a free text of its form. */
export interface ReportTicket {
  readonly ticketId: string;
  readonly createdAt: Date;
  readonly discarded: boolean;
  /** Imported from another help desk: it has no status history (ADR-0114, decisions 1 and 7). */
  readonly imported: boolean;
  readonly statusId: string | null;
  readonly statusCategory: StatusCategory | null;
  readonly priority: string;
  readonly topicId: string | null;
  readonly assigneeId: string | null;
  readonly companyId: string | null;
  readonly source: string;
  /** The tags of the ticket itself, never the ones of its company. */
  readonly tagIds: readonly string[];
  /** The product group and the alias it entered by (ADR-0116 §8); null for one that came in by neither. */
  readonly groupId: string | null;
  readonly aliasId: string | null;
  /** The chosen options by field: only of a `SELECT`, a `MULTI_SELECT` or a `CHECKBOX` (`true` or `false`). A field without an answer is absent. */
  readonly options: ReadonlyMap<string, readonly ReportOption[]>;
  readonly firstResponseAt: Date | null;
  readonly firstResponseClock: ReportSlaClock | null;
  readonly resolutionClock: ReportSlaClock | null;
}

/** An imported ticket and when it left the queue (solved, closed or discarded); null while it is open. */
export interface ImportedReportTicket {
  readonly ticket: ReportTicket;
  readonly leftAt: Date | null;
}

/**
 * Implemented by the ticketing context (ADR-0089 §1: `analytics` never reads another context's collection). A product that is not an id answers nothing, and an
 * unknown ticket is absent. `limit` bounds the read: a caller that must know whether there are more asks for one beyond its cap.
 */
export interface ReportTicketsReader {
  /** The tickets created in `[from, to)`, imported ones included, without the ones discarded today. */
  createdBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportTicket[]>;
  ticketsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ReportTicket>>;
  /**
   * The imported tickets created before `to` that were still open at `from` or later, read from what each one says now (ADR-0164: one resolved before `from` and
   * reopened after it counts as open).
   */
  importedOpenBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ImportedReportTicket[]>;
}
