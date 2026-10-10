/**
 * Which provider token was used: its `jti`, under the issuer that issued it AND the key that verified its signature (ADR-0046 §6, F27, F33). An organization may configure any
 * issuer string with keys of its own; binding the memory to the verifying key means tokens it signs can never burn the `jti` of a token another organization's keys verify,
 * while organizations that trust the same keys share it whatever URL they wrote for them.
 */
export interface UsedToken {
  /** The RFC 7638 thumbprint (SHA-256) of the public key that verified the signature: its cryptographic identity, never the text of a key set URL. */
  readonly verifyingKey: string;
  readonly issuer: string;
  readonly jti: string;
}

/**
 * Remembers the provider tokens that were already accepted, so that a token (a bridge token is a bearer credential that lives up to a minute) works once, in the whole
 * installation: a token used in one organization is refused in every other one that verifies it with the same key and issuer. The adapter forgets an entry once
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
