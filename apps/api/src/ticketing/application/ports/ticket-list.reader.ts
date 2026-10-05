import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketCursor } from '../ticket-cursor.js';

/**
 * Which tickets an agent may see, as data the store can put in its query (ADR-0017, ADR-0025). It is the same rule as
 * `TicketAccessPolicy.viewerOf`, written so that a query can apply it and nobody has to filter afterwards: a ticket is visible when its
 * product is one the agent is `SUPERVISOR` or more in (every team of it), or one they have any role in and its OWNER team is one of
 * theirs. A role in one product grants nothing in another, and a membership of a team without a role in its product shows nothing.
 */
export interface TicketVisibilityScope {
  /** The products where the agent is at least `SUPERVISOR`. */
  readonly supervisedProductIds: readonly string[];
  /** The products where the agent has any role. */
  readonly memberProductIds: readonly string[];
  /** The teams the agent belongs to. */
  readonly teamIds: readonly string[];
}

/** One agent, or nobody. */
export type AssigneeFilter = { readonly agentId: string } | 'UNASSIGNED';

export interface TicketListCriteria {
  readonly scope: TicketVisibilityScope;
  /** Narrow the tickets the scope lets through; each one only ever takes tickets away. */
  readonly productId?: string;
  readonly ownerTeamId?: string;
  readonly statusCategory?: StatusCategory;
  readonly assignee?: AssigneeFilter;
  /** Where the previous page ended; the first page has none. */
  readonly after?: TicketCursor;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * What an agent reads of a ticket in a list: the facts of the ticket and the requester WITHOUT an address (golden rule 7: the list
 * does not need it, and the store does not even read it). A list shows product tickets in a workflow: a discarded one has no category
 * and is counted apart (ADR-0024), and one in triage has no product.
 */
export interface TicketListRow {
  readonly id: string;
  readonly number: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly priority: TicketPriority;
  readonly topicId: string | null;
  readonly source: TicketSource;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
}

/**
 * The read side of the ticket list. The scope is part of the query, never a filter on the rows it returns: what the agent may not see
 * is never read. The order is `(createdAt, id)` newest first, which no write changes, so a page is the same page whatever happens to
 * the tickets meanwhile. It answers at most `limit` rows, as many as there are when fewer.
 */
export interface TicketListReader {
  page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]>;
}
