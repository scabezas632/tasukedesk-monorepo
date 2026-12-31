/** What a report reads of an escalation: ids and instants, never a reason, a summary or an outcome's text. */
export interface ReportEscalation {
  readonly escalationId: string;
  readonly ticketIds: readonly string[];
  /** The team that has it, or the one that closed it. */
  readonly teamId: string;
  readonly openedAt: Date;
  /** Null while it is open. */
  readonly closure: { readonly at: Date; readonly kind: 'RESOLVED' | 'RETURNED' } | null;
}

/** Implemented by the escalations context (ADR-0089 §1). A product that is not an id answers nothing; `limit` as in `ReportTicketsReader`. */
export interface ReportEscalationsReader {
  openedBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportEscalation[]>;
  closedBetween(productId: string, from: Date, to: Date, limit: number): Promise<readonly ReportEscalation[]>;
}
