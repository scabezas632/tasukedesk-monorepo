import type { ArticleReading, ReadingPlace, ReadingTally } from '../../domain/article-reading.js';
import type { ArticleLanguage } from '../../domain/article.js';

/** A reading that led to a ticket, with the product that both belong to. */
export interface TicketReading extends ArticleReading {
  readonly productId: string;
}

/** From an instant until another, which is not in it. */
export interface IndicatorPeriod {
  readonly from: Date;
  readonly to: Date;
}

export interface RecordedReading {
  /** That of the reading, when it is another one. */
  readonly id: string;
  readonly productId: string;
  readonly contactId: string;
  readonly articleId: string;
  readonly place: ReadingPlace;
  /** The one they read it in. */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
  readonly since: Date;
  readonly resolved?: boolean | undefined;
}

/**
 * What the customers read of the academy (ADR-0170 §4, §10), in the organization of the context. It is personal data that has to be erasable and forgotten after its term, so a reading
 * is no event: the audit trail has a term of its own and is erased for nobody (ADR-0191 §6). Any letter case of an id finds it, and a value that is not an id finds nothing.
 */
export interface ArticleReadingStore {
  /** The customer opened the article, or answered it: the same reading while it is in the same place, newer than `since` and led to no ticket; another one otherwise. Without an answer it keeps the one it had, and of several languages it keeps the last (ADR-0172 §3). */
  record(reading: RecordedReading): Promise<void>;
  /** The customer opened a ticket after what they read in these moments, both included. Said again, it changes nothing. */
  linkTicket(ticket: { readonly ticketId: string; readonly productId: string; readonly contactId: string; readonly from: Date; readonly until: Date }): Promise<void>;
  /** The articles the person opened in the product, each once, as they opened it last, the newest first: `limit` at most. */
  latestOf(contactId: string, productId: string, limit: number): Promise<readonly ArticleReading[]>;
  /** What was read before the ticket, the newest first. */
  ofTicket(ticketId: string): Promise<readonly TicketReading[]>;
  /** What the customers read of the product in the period, by article; one nobody read is not named. The `tickets` of the whole count each one once, whatever was read in a request before it. */
  tallyOf(productId: string, period: IndicatorPeriod): Promise<{ readonly tickets: number; readonly articles: ReadonlyMap<string, ReadingTally> }>;
  /** How many readings of the person each of these products keeps; a product without any is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  /** Erases what the product keeps of the person and says how many readings those were. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<number>;
}
