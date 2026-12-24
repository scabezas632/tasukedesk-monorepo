import type { ArticleReading } from '../../domain/article-reading.js';

/** A reading that led to a ticket, with the product that both belong to. */
export interface TicketReading extends ArticleReading {
  readonly productId: string;
}

/**
 * What the customers read of the academy (ADR-0170 §4, §10), in the organization of the context. It is personal data that has to be erasable and forgotten after its term, so a reading
 * is no event: the outbox and the audit trail are never purged. Any letter case of an id finds it, and a value that is not an id finds nothing.
 */
export interface ArticleReadingStore {
  /** The customer opened the article, or answered it: the same reading while it is newer than `since` and led to no ticket; another one, under `id`, otherwise. Without an answer it keeps the one it had. */
  record(reading: { readonly id: string; readonly productId: string; readonly contactId: string; readonly articleId: string; readonly at: Date; readonly since: Date; readonly resolved?: boolean | undefined }): Promise<void>;
  /** The customer opened a ticket after what they read in these moments, both included. Said again, it changes nothing. */
  linkTicket(ticket: { readonly ticketId: string; readonly productId: string; readonly contactId: string; readonly from: Date; readonly until: Date }): Promise<void>;
  /** What was read before the ticket, the newest first. */
  ofTicket(ticketId: string): Promise<readonly TicketReading[]>;
  /** How many readings of the person each of these products keeps; a product without any is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Erases what the product keeps of the person and says how many readings those were. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<number>;
}
