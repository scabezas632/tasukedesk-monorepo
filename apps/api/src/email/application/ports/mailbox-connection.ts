import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';

/** Whether a product of the organization exists: a mailbox is never registered for one that does not. The products context implements it. */
export interface MailboxProductDirectory {
  exists(productId: string): Promise<boolean>;
}

export type AuthorizationExchange =
  | { readonly kind: 'OK'; readonly refreshToken: string | null; readonly scope: string }
  | { readonly kind: 'REJECTED' }
  | { readonly kind: 'UNAVAILABLE' };

/**
 * The installation's OAuth client at the mail provider (ADR-0048 §2): the consent URL (to the redirect URI the installation registered, the panel's callback),
 * the exchange of the code the browser brings back, and the revocation of a refresh token. `configured: false` when the installation has no client.
 */
export interface MailboxAuthorizer {
  readonly configured: boolean;
  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string; readonly loginHint: string }): string;
  exchange(input: { readonly code: string; readonly codeVerifier: string }): Promise<AuthorizationExchange>;
  /** Best effort: the provider forgets the grant. */
  revoke(refreshToken: string): Promise<void>;
}

/** A connection of a mailbox that was started and not finished yet: what binds the browser's return to it. Kept a few minutes, used once. */
export interface MailboxConnectionAttempt {
  /** SHA-256 of the `state` sent to the provider: the key of the attempt. */
  readonly stateHash: string;
  readonly mailboxId: string;
  /** Who started it: only they finish it. */
  readonly agentId: string;
  /** The PKCE verifier, sealed (`connectionVerifierContext`). */
  readonly codeVerifier: SealedSecret;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** The attempts in progress, in the organization of the work. `consume` is atomic: of two returns with one state exactly one gets it; an expired one is nobody's. */
export interface MailboxConnectionAttemptStore {
  save(attempt: MailboxConnectionAttempt): Promise<void>;
  /** The attempt of `stateHash` started by `agentId`, unexpired and not consumed yet, consumed now; nothing for anybody else (the attempt stays). */
  consume(stateHash: string, agentId: string, now: Date): Promise<Option<MailboxConnectionAttempt>>;
}

/** The random values of an attempt (RFC 7636) and the digests they are kept as. */
export interface ConnectionSecrets {
  /** A fresh value of at least 256 random bits, base64url. */
  random(): string;
  /** The PKCE S256 challenge of a verifier. */
  challengeOf(verifier: string): string;
  /** SHA-256 hex. */
  digestOf(value: string): string;
}
