import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';

/** A connection that was started and not finished yet: what binds the browser's return from Linear to it. Kept ten minutes, used once. */
export interface LinearConnectionAttempt {
  /** SHA-256 of the `state` sent to Linear: the key of the attempt (never the state itself). */
  readonly stateHash: string;
  /** Who started it: only they finish it. */
  readonly agentId: string;
  /** The PKCE verifier, sealed (`linearVerifierContext`). */
  readonly codeVerifier: SealedSecret;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** The attempts in progress, in the organization of the work. `consume` is atomic: of two returns with one state exactly one gets it; an expired one is nobody's. */
export interface LinearConnectionAttemptStore {
  save(attempt: LinearConnectionAttempt): Promise<void>;
  /** The attempt of `stateHash` started by `agentId`, unexpired and not consumed yet, consumed now; nothing for anybody else (the attempt stays). */
  consume(stateHash: string, agentId: string, now: Date): Promise<Option<LinearConnectionAttempt>>;
}

/** The random values of an attempt (RFC 7636) and the digests they are kept as. */
export interface LinearConnectionSecrets {
  /** A fresh value of at least 256 random bits, base64url. */
  random(): string;
  /** The PKCE S256 challenge of a verifier. */
  challengeOf(verifier: string): string;
  /** SHA-256 hex. */
  digestOf(value: string): string;
}
