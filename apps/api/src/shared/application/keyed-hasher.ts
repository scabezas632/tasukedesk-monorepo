/**
 * A keyed hash (HMAC) of a value a store must hold without being able to give it back, such as an e-mail address that only needs to be counted: a bare hash of
 * an address is reversed by hashing a list of addresses, a keyed one is not without the key. Application port; the key comes from the installation's sealing key
 * (ADR-0046 §4). Without one it is unavailable and never falls back to an unkeyed hash.
 */
export interface KeyedHasher {
  readonly available: boolean;
  /** Hex HMAC-SHA-256 of `value` under a key of its own per `purpose`; `undefined` when unavailable. */
  digest(purpose: string, value: string): string | undefined;
}
