/** Where each product is, by its calendar: the day a certificate names is the one it was there (ADR-0170 §7). Implemented by products, also for one that is not active; `UTC` when it does not know. */
export interface KnowledgeCalendar {
  timeZoneOf(productId: string): Promise<string>;
}
