/**
 * What deleting a product asks of the tickets before it takes a contact with it (ADR-0114 §3): which contacts have at least one ticket, in any product or in triage,
 * discarded ones included. `knownInProductIds` cannot answer it: it misses triage tickets and follows the tickets through the outbox, so it may lag. Implemented by the
 * ticketing context, which owns the tickets; contacts never import it.
 */
export interface ContactTicketHolderReader {
  /** Those of `contactIds` (of the tenant of the context) that have a ticket. A value that is not an id has none. */
  withTickets(contactIds: readonly string[]): Promise<ReadonlySet<string>>;
}
