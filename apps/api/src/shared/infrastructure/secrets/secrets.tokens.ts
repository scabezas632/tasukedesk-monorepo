/** Injection token of the `SecretSealer` port (wiring only). */
export const SECRET_SEALER = Symbol('SecretSealer');
/** `KeyedHasher`: HMAC with a key derived from the active sealing key, for values a store must not be able to give back. */
export const KEYED_HASHER = Symbol('KeyedHasher');
