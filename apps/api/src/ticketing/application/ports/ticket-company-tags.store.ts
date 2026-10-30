import type { Option } from '../../../shared/kernel/result.js';

/** What the read field of a ticket is computed from (ADR-0091 §4): its product and the company of its snapshot of the customer (ADR-0041), and what the field holds now. */
export interface TicketCompanyTagsState {
  /** `null` for a ticket in triage, which has no product yet. */
  readonly productId: string | null;
  /** `null` when the snapshot of the customer has no company. */
  readonly companyId: string | null;
  /** The read field as stored; empty for a ticket it was never written on. */
  readonly companyTagIds: readonly string[];
}

/** Where a walk over the tickets of a company stands: the instant a ticket was created and its id, an order no write changes. */
export interface CompanyTicketPosition {
  readonly id: string;
  readonly createdAt: Date;
}

/**
 * ADR-0091 §4: the read field `companyTagIds` of the tickets, outside the Ticket aggregate. No use case of the ticket writes it, it is in no event of the ticket nor in
 * its history; it exists only for the inbox to show and filter, and `RefreshTicketCompanyTags` keeps it from the outbox. Reads and writes join the unit of work of the
 * caller; every id is canonical text and a value that is not an id reaches no store.
 */
export interface TicketCompanyTagsStore {
  /** The product, the company and the read field of the ticket now; none for a ticket that does not exist in the tenant. */
  stateOf(ticketId: string): Promise<Option<TicketCompanyTagsState>>;
  /**
   * The tickets whose product is `productId` and whose snapshot has `companyId`, in every state (CLOSED and discarded included), newest first after `after`, at most
   * `limit`: a stable walk (the creation of a ticket never changes) that a write of the read field does not move.
   */
  ticketsOf(productId: string, companyId: string, limit: number, after?: CompanyTicketPosition): Promise<readonly CompanyTicketPosition[]>;
  /**
   * Sets the read field of those of `ticketIds` that STILL have that product and that company (a ticket that changed company or product since it was read is left
   * alone: the event of that change refreshes it). Every write modifies the document, even with the same set, so two units of work that write one ticket always
   * conflict and the later one reads again. Answers how many tickets it wrote.
   */
  write(ticketIds: readonly string[], where: { readonly productId: string | null; readonly companyId: string | null }, tagIds: readonly string[]): Promise<number>;
}
