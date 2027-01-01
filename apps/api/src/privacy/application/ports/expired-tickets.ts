import type { TicketCuts } from '../../domain/data-retention.js';

/** Implemented by the ticketing context: the tickets whose period is over and that still hold something of somebody (ADR-0191 §6). */
export interface ExpiredTickets {
  /** `tickets`: all of them. `discarded`: the part of those that were discarded. `held`: the ids that no period reaches. */
  count(cuts: TicketCuts, held: readonly string[]): Promise<{ readonly tickets: number; readonly discarded: number }>;
}
