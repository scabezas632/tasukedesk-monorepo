/** One split of a ticket (ADR-0035 §5, ADR-0095 §10): the ticket a customer message of it became, in this product or another one, by ids. */
export interface TicketSplit {
  readonly ticketId: string;
  readonly messageId: string;
}

/**
 * The tickets split from a ticket, for its view («Dividido a IBU-1043»): every ticket whose origin is a SPLIT of `ticketId`, with the message it copied. None for
 * a ticket nobody split, or a value that is not an id. A read of the tickets' origins only (ids), never of their content.
 */
export interface TicketSplitsReader {
  splitsOf(ticketId: string): Promise<readonly TicketSplit[]>;
}
