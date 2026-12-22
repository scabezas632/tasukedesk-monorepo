/** An escalation that was resolved: when it was opened and when its team resolved it. */
export interface ResolvedEscalation {
  readonly openedAt: Date;
  readonly resolvedAt: Date;
}

/** A ticket and when it was resolved. */
export interface ResolvedTicket {
  readonly ticketId: string;
  readonly resolvedAt: Date;
}

/**
 * What the support indicators ask of the escalations (ADR-0164), implemented by the escalations context (ADR-0089 §1: `analytics` never reads another context's
 * collection). Ids and instants only, never a reason, a summary or an outcome.
 */
export interface SupportEscalationsReader {
  /** The escalations of the product resolved in `[from, to)`. A returned one is not resolved. A product that is not an id answers none. */
  resolvedBetween(productId: string, from: Date, to: Date): Promise<readonly ResolvedEscalation[]>;
  /**
   * Which of the tickets had been escalated when they were resolved, whatever became of the escalation. A ticket linked afterwards to an escalation that was older
   * than its resolution (ADR-0066, a reopened ticket) is not one of them.
   */
  escalatedBefore(resolutions: readonly ResolvedTicket[]): Promise<ReadonlySet<string>>;
}
