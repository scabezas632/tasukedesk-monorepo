/**
 * What a person reads of a personal access token (ADR-0131 §4): whose it is, the name its owner gave it, the non-secret `prefix` that identifies it, when it was
 * created, when it expires (`null`: never), when it was last used (a minute's resolution) and whether it is revoked. NEVER the secret and never its hash: the plaintext
 * exists only in the creation response, and the store does not even read the hash (golden rule 10).
 */
export interface PersonalAccessTokenRow {
  readonly id: string;
  readonly agentId: string;
  readonly name: string;
  readonly prefix: string;
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface PersonalAccessTokenListCriteria {
  /** Only the tokens of this agent. */
  readonly agentId?: string;
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the personal access tokens: a listing with its own filter and projection. The order is the id of the token, newest first (UUIDv7 is the order
 * of creation, which no write changes), so a page is the same page whatever happens to the tokens meanwhile.
 */
export interface PersonalAccessTokenReader {
  /** At most `limit` rows, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: PersonalAccessTokenListCriteria): Promise<readonly PersonalAccessTokenRow[]>;
}
