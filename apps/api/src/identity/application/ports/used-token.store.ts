/**
 * Which provider token was used: its `jti`, under the issuer that issued it AND the key set that verified it (ADR-0046 §6, F27). An organization may configure any issuer
 * string with keys of its own; binding the memory to the key set means tokens it signs can never burn the `jti` of a token another organization's key set verifies.
 */
export interface UsedToken {
  /** The key set URL that verified the token. */
  readonly keySet: string;
  readonly issuer: string;
  readonly jti: string;
}

/**
 * Remembers the provider tokens that were already accepted, so that a token (a bridge token is a bearer credential that lives up to a minute) works once, in the whole
 * installation: a token used in one organization is refused in every other one that verifies it with the same key set and issuer. The adapter forgets an entry once
 * `expiresAt` has passed (no token can verify after its `exp`).
 */
export interface UsedTokenStore {
  /**
   * Marks `token` as used until `expiresAt`. `true` if it was not used before (this caller won); `false` if it was. Atomic: of several concurrent claims of the same
   * token exactly one gets `true`. A store that cannot answer throws: a token is never accepted on a guess.
   */
  claim(token: UsedToken, expiresAt: Date): Promise<boolean>;

  /**
   * Forgets the claim of `token`, so the same token can be presented again: used when the login that claimed it failed afterwards for a reason that is not the token's (the
   * budget of the identity, a store that could not write), so a retry is not told its token was replayed. Nothing to forget is not an error. A store that cannot answer throws.
   */
  release(token: UsedToken): Promise<void>;
}
