export interface GeneratedApiKey {
  /** `tsk_<prefix>_<secret>`. Shown to the creator once; never stored, never logged. */
  readonly plaintext: string;
  readonly prefix: string;
  readonly secretHash: string;
}

export interface ParsedApiKey {
  readonly prefix: string;
  /** Hash of the presented secret, to compare with the stored one. */
  readonly secretHash: string;
}

/** Everything that touches key material: random generation, hashing and constant-time comparison. */
export interface ApiKeySecrets {
  generate(): GeneratedApiKey;
  /** `undefined` when the value is not shaped like a key (nothing is looked up for it). */
  parse(presented: string): ParsedApiKey | undefined;
  /** Constant time. */
  matches(presentedHash: string, storedHash: string): boolean;
}
