import type { TopicRow } from './topic.reader.js';

/** ADR-0110 §2: a product an agent may send an internal request to: its id, its name and its ACTIVE topics (with parent and depth), in no particular order. */
export interface InternalRequestTargetRow {
  readonly id: string;
  readonly name: string;
  readonly topics: readonly TopicRow[];
}

/**
 * The read side of the targets of an internal request (ADR-0110 §2): the ACTIVE products of the organization (the tenant of the request) whose PRODUCT_ADMIN turned
 * on «Recibe solicitudes internas», each with its active topics. Nothing about their teams, tickets or customer identity. An organization has a handful of products
 * and a tree is small (ADR-0042), so it is not paged. In no particular order: the use case sorts.
 */
export interface InternalRequestTargetsReader {
  list(): Promise<readonly InternalRequestTargetRow[]>;
}
