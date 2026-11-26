import type { TicketRowsCriteria } from './ticket-list.reader.js';

/** ADR-0082 §1: the engines behind the port. `text` is MongoDB's text indexes (always there); `atlas` is Atlas Search. */
export const TICKET_SEARCH_ENGINES = ['text', 'atlas'] as const;
export type TicketSearchEngine = (typeof TICKET_SEARCH_ENGINES)[number];

/**
 * What a search narrows by besides the text: the visibility scope of the agent and the filters of the list, exactly as `TicketListFilters.resolve` hands them
 * to the list (`ResolvedTicketFilters`). A search has no order of its own to ask for (relevance), no cursor and no page size: the use case pages the ids it answers.
 */
export type TicketSearchFilters = TicketRowsCriteria;

export interface TicketSearchCriteria extends TicketSearchFilters {
  /**
   * What the agent typed, already trimmed and in NFC by the use case. Words only: an adapter never reads an operator in it (a phrase in quotes, a word negated with a
   * leading `-`); each adapter makes it safe for its engine. PERSONAL DATA (ADR-0082 §7): never logged, measured or kept.
   */
  readonly text: string;
  /** The most ids to answer (the cap of a search, ADR-0082 §5). A use case that must tell a truncated result asks for one more. */
  readonly limit: number;
  /**
   * ADR-0104 §6: what a restricted search (the MCP's) may match. Absent: the panel's search, unchanged (every field of the ticket and every searchable message,
   * internal notes included, ADR-0082 §6).
   */
  readonly restriction?: TicketSearchRestriction;
}

/**
 * ADR-0104 §6: a search that matches the fields of the ticket (number, subject, excerpt, name of the contact) and, of the messages, only the `PUBLIC` ones of
 * `productIds` (none: the fields only). Internal notes never match, whatever products are given. Both conditions are part of the query of the candidates in
 * every engine, never applied to what an engine already capped: a message whose product is unknown (`MessageDoc.productId` absent) never matches, and a ticket
 * found only by a message must itself be of one of `productIds`.
 */
export interface TicketSearchRestriction {
  readonly messages: { readonly visibility: 'PUBLIC'; readonly productIds: readonly string[] };
}

export interface TicketSearchResult {
  /** The tickets that match, most relevant first and, at equal relevance, the newest first; at most `limit`. Ids only: never a fragment of the text that matched. */
  readonly ticketIds: readonly string[];
  /** The engine that answered, so the use case can tell a fallback (`degraded`, ADR-0082 §3). */
  readonly engine: TicketSearchEngine;
  /**
   * The engine stopped at a cap of candidates of its own BEFORE the filters of the list narrowed them (Atlas Search: `ATLAS_SEARCH_CANDIDATES`). With fewer
   * `ticketIds` than `limit`, the answer may then miss matches; absent when the engine read every candidate (the text indexes always do).
   */
  readonly capped?: true;
}

/**
 * ADR-0082 §1: full-text search over the tickets an agent may list. The scope and the filters are part of the QUERY, as for `TicketListReader.page`: what the agent
 * may not see is never read, and only tickets of the tenant of the context are. It knows nothing of the panel, the URL or which engine the organization chose.
 */
export interface TicketSearch {
  search(criteria: TicketSearchCriteria): Promise<TicketSearchResult>;
}
