import type { Option } from '../../../shared/kernel/result.js';

/**
 * What a PRODUCT_ADMIN reads of a team (ADR-0017, ADR-0019): its name, its level (1 is the help desk, ADR-0025) and who belongs to it, by agent id. Not the names of its
 * members: they are an agent's data, which only a platform admin reads (`AgentReader`), and a team is no way around that.
 */
export interface TeamRow {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly level: number;
  /** Derived from the level, never stored: level 1. */
  readonly helpDesk: boolean;
  readonly memberIds: readonly string[];
}

export interface TeamListCriteria {
  /** The teams of this product. */
  readonly productId: string;
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the teams (docs/04 "Administración de la configuración"): a listing is a read with its own filter and projection, never a load of every aggregate. The
 * order is the id of the team, newest first (UUIDv7 is the order of creation, which no write changes), so a page is the same page whatever happens to the teams meanwhile.
 */
export interface TeamReader {
  /** At most `limit` rows of the product, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: TeamListCriteria): Promise<readonly TeamRow[]>;
  /** `None` for a team that does not exist and for a value that is not an id (the use case asks with the canonical id, but a reader must not throw on text). */
  findById(id: string): Promise<Option<TeamRow>>;
}
