export interface GeneratedSessionToken {
  /** `tsr_<secret>`. Handed to the panel BFF once; never stored, never logged. */
  readonly plaintext: string;
  /** SHA-256 (hex) of the secret part: the only form the session keeps. */
  readonly hash: string;
}

/** Everything that touches refresh token material: random generation and hashing. */
export interface SessionTokens {
  generate(): GeneratedSessionToken;
  /** The hash of a presented token, or `undefined` when it is not shaped like one (nothing is looked up for it). */
  hashOf(presented: string): string | undefined;
}
