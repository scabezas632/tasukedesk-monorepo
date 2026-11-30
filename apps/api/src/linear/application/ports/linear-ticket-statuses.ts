import type { Option } from '../../../shared/kernel/result.js';

/** Where a ticket stands in its product's workflow, as the status sync reads it (ADR-0124 §6): ids only. */
export interface LinearTicketStatus {
  readonly ticketId: string;
  /** `null` while the ticket is in triage. */
  readonly productId: string | null;
  /** The status of the product's catalog it is in; `null` out of the workflow (in triage, or discarded). */
  readonly statusId: string | null;
}

/** The ticketing side of the status sync (ADR-0124 §6), read now from the ticket itself, in the organization of the work in progress. */
export interface LinearTicketStatusReader {
  /** `None` when the ticket does not exist in the organization. */
  statusOf(ticketId: string): Promise<Option<LinearTicketStatus>>;
}
