import type { Scope } from '../../../shared/kernel/actor-ref.js';

/**
 * What a platform admin reads of an API key (ADR-0016, golden rule 10): which product it is for, what it is for (the label), its scopes, the non-secret `prefix` that
 * identifies it, who created it and when, when it was last used (a minute's resolution) and whether it is revoked. NEVER the secret and never its hash: the plaintext
 * exists only in the creation response, and the store does not even read the hash.
 */
export interface ApiKeyRow {
  readonly id: string;
  readonly productId: string;
  readonly label: string;
  readonly scopes: readonly Scope[];
  readonly prefix: string;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface ApiKeyListCriteria {
  /** Only the keys of this product. */
  readonly productId?: string;
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the API keys: a listing with its own filter and projection (golden rule 10: the hash is not read). The order is the id of the key, newest first
 * (UUIDv7 is the order of creation, which no write changes), so a page is the same page whatever happens to the keys meanwhile.
 */
export interface ApiKeyReader {
  /** At most `limit` rows, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: ApiKeyListCriteria): Promise<readonly ApiKeyRow[]>;
}
