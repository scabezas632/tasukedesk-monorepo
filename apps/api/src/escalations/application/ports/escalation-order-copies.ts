/** ADR-0161 §9: the copy of the first ticket that an escalation keeps to be sorted by (the rank of its priority, as the ticket list ranks it, and its subject). */
export interface FirstTicketCopy {
  readonly ticketId: string;
  /** The ticket's own version when it was read: a copy of an older one never replaces a newer one. */
  readonly version: number;
  readonly priorityRank: number;
  /** Personal data: it is written under `pii`, and it is in no row, response, log, event or cursor. */
  readonly subject: string | null;
}

/**
 * What writes and finds the copy (ADR-0161 §9). The copy is NOT part of the escalation aggregate, its snapshot or its document mapper: `save` never writes it and
 * never wipes it, and this port never changes anything else of the escalation (not its version).
 */
export interface EscalationOrderCopies {
  /** The ids of the escalations (open or closed) whose FIRST ticket (`ticketIds[0]`) is this one, in id order after `afterId`, at most `limit`. */
  idsWithFirstTicket(ticketId: string, limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * Writes the copy of the escalation when it has none, has the copy of another ticket, or one of an older `version`, and only when `ticketId` is its first ticket
   * now. `true` when it wrote, `false` when there was nothing to change (a late or repeated event, or an escalation that is gone).
   */
  writeFirstTicket(escalationId: string, copy: FirstTicketCopy): Promise<boolean>;
}
