/**
 * A secret sealed at rest (ADR-0046 §4): opaque, versioned text that only the installation's `SecretSealer` opens. It is what the domain and the stores keep
 * (a client secret, a private key); the plaintext never is. Never logged, never returned by the API.
 */
export type SealedSecret = string & { readonly __sealed: unique symbol };
