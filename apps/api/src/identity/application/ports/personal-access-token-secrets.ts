export interface GeneratedPersonalAccessToken {
  /** `tsp_<prefix>_<secret>`. Shown to its owner once; never stored, never logged. */
  readonly plaintext: string;
  readonly prefix: string;
  readonly secretHash: string;
}

export interface ParsedPersonalAccessToken {
  readonly prefix: string;
  /** Hash of the presented secret, to compare with the stored one (and to find the tenant in the global directory). */
  readonly secretHash: string;
}

/** Everything that touches personal access token material: random generation, hashing and constant-time comparison (ADR-0131 §2). */
export interface PersonalAccessTokenSecrets {
  generate(): GeneratedPersonalAccessToken;
  /** `undefined` when the value is not shaped like a personal access token (nothing is looked up for it): an API key (`tsk_`) never is one. */
  parse(presented: string): ParsedPersonalAccessToken | undefined;
  /** Constant time. */
  matches(presentedHash: string, storedHash: string): boolean;
}
