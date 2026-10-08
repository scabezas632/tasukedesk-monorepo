export interface GeneratedSessionToken {
  /** `tsr_<secret>`. Handed to the panel BFF once; never stored, never logged. */
  readonly plaintext: string;
  /** SHA-256 (hex) of the secret part: the only form the session keeps. */
  readonly hash: string;
}

/** Everything that touches refresh token material: random generation and hashing. */
export interface SessionTokens {
  /** A fresh random token: the first one of a session, issued when it is opened. */
  generate(): GeneratedSessionToken;
  /**
   * The token that follows the one whose hash is `presentedHash` in `sessionId`. It is DERIVED from a server secret, never drawn at random, so presenting the same token again (a retry
   * of a refresh whose answer was lost, or a slow original that finishes after its retry) yields the same successor and nothing forks. Nothing is stored to make that possible: the
   * session keeps the hash of the successor as it keeps any other.
   */
  successorOf(sessionId: string, presentedHash: string): GeneratedSessionToken;
  /** The hash of a presented token, or `undefined` when it is not shaped like one (nothing is looked up for it). */
  hashOf(presented: string): string | undefined;
}
