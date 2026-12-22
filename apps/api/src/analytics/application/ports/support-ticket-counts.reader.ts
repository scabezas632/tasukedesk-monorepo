/** How many imported tickets were open at an instant, and how many of those were created before an older one. */
export interface ImportedOpenTickets {
  readonly openCount: number;
  readonly olderCount: number;
}

/**
 * What the support indicators ask of the tickets of a product (ADR-0164), implemented by the ticketing context (ADR-0089 §1: `analytics` never reads another
 * context's collection). Counts only. A product that is not an id answers zero.
 */
export interface SupportTicketCountsReader {
  /** The tickets created in `[from, to)`, imported ones included, without the ones discarded today. */
  createdBetween(productId: string, from: Date, to: Date): Promise<number>;
  /**
   * The tickets IMPORTED from another help desk that were open at `instant`, which the status projection never holds (ADR-0114 decisions 1 and 7), and how many of
   * them were created before `olderThan`. Read from what each ticket says now: one resolved before the instant and reopened after it counts as open.
   */
  importedOpenAt(productId: string, instant: Date, olderThan: Date): Promise<ImportedOpenTickets>;
}
