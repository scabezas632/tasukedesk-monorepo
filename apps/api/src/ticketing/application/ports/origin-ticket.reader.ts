import type { TicketSource } from '../../domain/ticket-vocabulary.js';

/** The ticket another one came from, as far as ADR-0147 needs it: where it is and who its customer is, never their address (golden rule 7). */
export interface OriginTicket {
  readonly ticketId: string;
  readonly source: TicketSource;
  /** `null` only for a ticket in triage, which has no product. */
  readonly productId: string | null;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  /** ADR-0191 §5: since when the data of that customer are frozen. Absent for any other. */
  readonly frozenAt?: Date;
}

/**
 * ADR-0147 §2: the ticket each of these came from, by the id asked about: the origin of its dependency (ADR-0110 §3) or, without one, the ticket it was moved or
 * split from (ADR-0095). One step, for a whole page at once; a ticket that came from none is left out. Ids are canonical text, taken from stored tickets.
 */
export interface OriginTicketReader {
  originsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, OriginTicket>>;
}
