import type { TopicRow } from './topic.reader.js';

/** ADR-0095 section 2: a product a ticket may be moved to: its id, its name and its ACTIVE topics (with parent and depth), in no particular order. */
export interface TicketMoveTargetRow {
  readonly id: string;
  readonly name: string;
  readonly topics: readonly TopicRow[];
}

/**
 * The read side of the destinations of a move (ADR-0095 section 2): the products of the organization (the tenant of the request) that take tickets, as `OpenTicket`
 * decides it (`ProductReadiness`: ACTIVE and with its level-1 team), each with its active topics. Nothing about their teams, tickets or customer identity. An
 * organization has a handful of products and a tree is small (ADR-0042), so it is not paged. In no particular order: the use case sorts.
 */
export interface TicketMoveTargetsReader {
  list(): Promise<readonly TicketMoveTargetRow[]>;
}
