import type { TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketCursor } from '../ticket-cursor.js';

/**
 * What the triage team reads of a ticket in the queue (ADR-0018): the facts of a ticket that has no product, owner team or status yet, and the requester WITHOUT an address
 * (golden rule 7: the queue does not need it, and the store does not even read it).
 */
export interface TriageTicketRow {
  readonly id: string;
  readonly number: string;
  readonly priority: TicketPriority;
  readonly source: TicketSource;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
  /** What the ticket is about (ADR-0039), or `null`. Personal data: only the triage team reads it. */
  readonly subject: string | null;
  readonly excerpt: string;
  /** ADR-0191 §5: since when its data are frozen. The row still has them: who is shown them is for the use case to say. */
  readonly frozenAt?: Date;
}

export interface TriageQueueCriteria {
  /** Where the previous page ended, in the `triage` order: the rank of its priority, its last activity (`createdAt` of the cursor) and its id. */
  readonly after?: TicketCursor & { readonly priorityRank: number };
  readonly limit: number;
}

/**
 * The read side of the triage queue of the organization (ADR-0018; every store is scoped to the tenant of the request, ADR-0030): the tickets in `PENDING_TRIAGE`,
 * in the `triage` order of the inbox (URGENT first, then the longest wait: the oldest last activity, then the id). A ticket that left triage (classified or discarded)
 * is not in it. Who may read it is the use case's to decide before asking.
 */
export interface TriageQueueReader {
  /** At most `limit` rows, after the cursor when it is given. A cursor whose id is not an id answers nothing. */
  page(criteria: TriageQueueCriteria): Promise<readonly TriageTicketRow[]>;
  /** How many tickets wait in the queue: the badge of the panel. */
  count(): Promise<number>;
}
