/** What the resolution indicators read of a ticket as it is now (ADR-0165): ids and instants only, never its content. */
export interface ResolutionTicket {
  readonly discarded: boolean;
  /** The tags of the ticket itself, never the ones of its company. */
  readonly tagIds: readonly string[];
  readonly topicId: string | null;
  /** The stored RESOLUTION clock of the SLA; null without one. */
  readonly resolutionClock: { readonly breachedAt: Date | null; readonly metAt: Date | null; readonly suspended: boolean } | null;
}

/**
 * Implemented by the ticketing context (ADR-0089 §1: `analytics` never reads another context's collection). A ticket that does not exist, or an id that is not
 * one, is absent.
 */
export interface ResolutionTicketsReader {
  ticketsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ResolutionTicket>>;
}
