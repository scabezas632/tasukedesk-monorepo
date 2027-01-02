import type { TicketCuts } from '../../domain/data-retention.js';

/** Implemented by the ticketing context: the tickets whose period is over and that still hold something of somebody (ADR-0191 §6). */
export interface ExpiredTickets {
  /** `tickets`: all of them. `discarded`: the part of those that were discarded. `held`: the ids that no period reaches. */
  count(cuts: TicketCuts, held: readonly string[]): Promise<{ readonly tickets: number; readonly discarded: number }>;
  /** The next ones to erase, the longest over first. */
  next(cuts: TicketCuts, held: readonly string[], limit: number): Promise<readonly string[]>;
  /** Which of these, chosen in an earlier run, go on: those still over and not held, and those whose ticket was erased already, because something of them may be left elsewhere. */
  stillDue(ticketIds: readonly string[], cuts: TicketCuts, held: readonly string[]): Promise<readonly string[]>;
  /** Its number, as people find it outside, and whether it was erased already; `undefined` when there is no such ticket. */
  find(ticketId: string): Promise<{ readonly number: string; readonly erased: boolean } | undefined>;
}
