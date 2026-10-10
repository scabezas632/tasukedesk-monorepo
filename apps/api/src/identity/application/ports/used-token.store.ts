/**
 * Remembers the `jti` of the provider tokens that were already accepted, so that a token (a bridge token is a bearer credential that lives up to a minute) works once.
 * Keyed by the token's ISSUER and `jti` in the whole installation (ADR-0046 §6): two issuers may issue the same `jti`, and a token used in one organization is refused in
 * every other one that trusts the same issuer. The adapter forgets an entry once `expiresAt` has passed (no token can verify after its `exp`).
 */
export interface UsedTokenStore {
  /**
   * Marks `jti` of `issuer` as used until `expiresAt`. `true` if it was not used before (this caller won); `false` if it was. Atomic: of several concurrent claims of the same
   * token exactly one gets `true`. A store that cannot answer throws: a token is never accepted on a guess.
   */
  claim(issuer: string, jti: string, expiresAt: Date): Promise<boolean>;

  /**
   * Forgets the claim of `jti` of `issuer`, so the same token can be presented again: used when the login that claimed it failed afterwards for a reason that is not the token's (the
   * budget of the identity, a store that could not write), so a retry is not told its token was replayed. Nothing to forget is not an error. A store that cannot answer throws.
   */
  release(issuer: string, jti: string): Promise<void>;
}
