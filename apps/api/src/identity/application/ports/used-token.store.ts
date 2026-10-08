/**
 * Remembers the `jti` of the provider tokens that were already accepted, so that a token (a bridge token is a bearer credential that lives up to a minute) works once.
 * Keyed by provider: two providers may issue the same `jti`. The adapter forgets an entry once `expiresAt` has passed (no token can verify after its `exp`).
 */
export interface UsedTokenStore {
  /**
   * Marks `jti` of `provider` as used until `expiresAt`. `true` if it was not used before (this caller won); `false` if it was. Atomic: of several concurrent claims of the same
   * token exactly one gets `true`. A store that cannot answer throws: a token is never accepted on a guess.
   */
  claim(provider: string, jti: string, expiresAt: Date): Promise<boolean>;

  /**
   * Forgets the claim of `jti` of `provider`, so the same token can be presented again: used when the login that claimed it failed afterwards for a reason that is not the token's (the
   * budget of the identity, a store that could not write), so a retry is not told its token was replayed. Nothing to forget is not an error. A store that cannot answer throws.
   */
  release(provider: string, jti: string): Promise<void>;
}
