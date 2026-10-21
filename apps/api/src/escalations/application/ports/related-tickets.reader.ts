/**
 * ADR-0076 §2: what escalations asks of ticketing's related tickets (`ticket_relations`): the ids of the tickets related DIRECTLY with a ticket, in the
 * organization of the context. Ids only.
 */
export interface RelatedTicketsReader {
  /**
   * The tickets related with `ticketId`, oldest relation first (at most 200, ADR-0076 §1). With `relatedBy`, only the relations made at or before it: the
   * related tickets of a ticket when it was escalated (a relation made afterwards links nothing on its own). A value that is not an id has none.
   */
  relatedTicketIdsOf(ticketId: string, relatedBy?: Date): Promise<readonly string[]>;
}
