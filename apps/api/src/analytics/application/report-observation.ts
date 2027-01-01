import type { ReportGrouping, ReportValue } from '../domain/report-card.js';

/** A stretch of time something took. */
export interface ReportSpan {
  readonly start: Date;
  readonly end: Date;
  /** The product it was spent in, whose calendar measures it in business hours. */
  readonly productId?: string;
}

/**
 * One thing a measure saw in the period (ADR-0192 §5): every measure becomes a list of these, and one calculation groups them, counts them and names the tickets
 * behind each figure, so that a chart, its table and its tickets cannot disagree.
 */
export interface ReportObservation {
  /** What is counted, once per group: a ticket, an escalation or a request. */
  readonly subjectId: string;
  /** The tickets of the product it leads to (§6). */
  readonly ticketIds: readonly string[];
  /** The instant that places it in the period and in its slice of time. */
  readonly at: Date;
  /** Only of a time. The spans of one subject in one group add up, and what they share counts once. */
  readonly span?: ReportSpan;
  /** Only of a target: whether it was met. */
  readonly met?: boolean;
  /** Its values of a grouping other than the time, never empty: `[null]` is «without», several are the tags of a ticket. */
  readonly values: (grouping: Exclude<ReportGrouping, { by: 'TIME' }>) => readonly ReportValue[];
}
