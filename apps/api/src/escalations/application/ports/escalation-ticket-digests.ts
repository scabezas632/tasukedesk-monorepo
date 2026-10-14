/** The fixed priorities of a ticket (ADR-0020), as ticketing names them. */
export type EscalationTicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

/**
 * What a list of escalations shows of each of its tickets: the number, what it is about (the subject, or the excerpt of the first customer message, ADR-0039)
 * and the priority. PERSONAL DATA (subject, excerpt): only for those who read the escalation, who read its tickets too (ADR-0055 §6). Never the contact.
 */
export interface EscalationTicketDigest {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly excerpt: string;
  readonly priority: EscalationTicketPriority;
}

/** What the escalations context asks of ticketing, which implements it: the digests of the tickets of a page of escalations, in one read. Unknown ids are left out. */
export interface EscalationTicketDigests {
  digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>>;
}
