/**
 * The counter behind `{PREFIX}-{sequence}` (ADR-0018): one per prefix, `TRI` included. A use case asks for the number BEFORE its
 * transaction and the counter is never rolled back, so an aborted ticket leaves a gap: that is expected, not a bug, and nothing
 * may compensate for it. Two callers never get the same number.
 */
export interface TicketNumberSequence {
  /** The next sequence of the prefix, starting at 1. */
  next(prefix: string): Promise<number>;
}
