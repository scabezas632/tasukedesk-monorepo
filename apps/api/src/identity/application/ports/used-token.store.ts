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
}
