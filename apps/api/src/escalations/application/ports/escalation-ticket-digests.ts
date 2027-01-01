import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/** The fixed priorities of a ticket (ADR-0020), as ticketing names them. */
export type EscalationTicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

/** The fixed category of a ticket's status (ADR-0002, golden rule 5). */
export type EscalationTicketStatusCategory = StatusCategory;

/**
 * What a list of escalations shows of each of its tickets: the number, what it is about (the subject, or the excerpt of the first customer message, ADR-0039)
 * and the priority. PERSONAL DATA (subject, excerpt): only for those who read the escalation, who read its tickets too (ADR-0055 §6). Never the contact.
 * ADR-0076 §3: the category of its status (`null` while it has none) and whether it was discarded, for a common reply to the tickets of the escalation; ticketing
 * always answers both, a digest built without them (a test double of another context) leaves them out of the wire.
 */
export interface EscalationTicketDigest {
  readonly id: string;
  readonly number: string;
  readonly subject: string | null;
  readonly excerpt: string;
  readonly priority: EscalationTicketPriority;
  readonly statusCategory?: EscalationTicketStatusCategory | null;
  readonly discarded?: boolean;
  /**
   * ADR-0155: the ticket's topic (`null`: none) and its tags, by id, in the order they were added: the escalation queues name them from the product's directory. Ids only,
   * never a name and nothing of the customer. Ticketing always answers both; a digest built without them (a test double of another context) leaves them out of the wire.
   */
  readonly topicId?: string | null;
  readonly tagIds?: readonly string[];
  /** ADR-0191 §5: since when its data are frozen. Absent when they are not, and once they were erased. */
  readonly frozenAt?: Date;
}

/**
 * What the level clocks need of the escalated ticket (ADR-0058 §8, ADR-0060 §4): its priority and the company in its contact snapshot, by id (`null`: none), which
 * picks the SLA policy. Never shown: the clocks read it, a list never does.
 */
export interface EscalationTicketSlaFacts {
  readonly priority: EscalationTicketPriority;
  readonly companyId: string | null;
}

/** R3 review: the customer of a ticket by id (its contact and the company of its snapshot), which an escalation keeps for the history of a customer. */
export interface EscalationTicketCustomer {
  readonly contactId: string | null;
  readonly companyId: string | null;
}

/**
 * What the escalations context asks of ticketing, which implements it: the digests of the tickets of a page of escalations, in one read (unknown ids are left
 * out), and the SLA facts of one ticket (`undefined` for an unknown one) or of several.
 */
export interface EscalationTicketDigests {
  digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>>;
  slaFactsOf(ticketId: string): Promise<EscalationTicketSlaFacts | undefined>;
  /** ADR-0066 §3: the SLA facts of every linked ticket of an escalation, in one read, by canonical id (unknown ids are left out), to pick its governing ticket. */
  slaFactsOfMany(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketSlaFacts>>;
  /** R3 review: the contact and company ids of one ticket (`undefined` for an unknown one); never an address or a name. */
  customerOf(ticketId: string): Promise<EscalationTicketCustomer | undefined>;
}
