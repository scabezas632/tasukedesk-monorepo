import type { Option, Result } from '../../../shared/kernel/result.js';
import type { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';
import type { CustomerIdentityConfig, CustomerTokenClaims } from './customer-token.verifier.js';

/** What the product said of its customer, for one visit to the portal (ADR-0176 §4). */
export interface PortalSignInClaims {
  /** The same as in the token of the widget: the same `sub` is the same person, with the same progress. */
  readonly customer: Omit<CustomerTokenClaims, 'tokenData'>;
  /** The number of the visit, as the portal gave it. */
  readonly nonce: string;
  readonly jti: string;
  /** From then on, the token could not be presented again. */
  readonly uselessFrom: Date;
}

/** Verifies the token that a product signs for its portal: with its keys and its issuer only, for an audience of its own, and for 5 minutes at most. That it is used once is for whoever asks. */
export interface PortalSignInVerifier {
  verifyForPortal(token: string, config: CustomerIdentityConfig): Promise<Result<PortalSignInClaims, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>>;
}

/** The short token that the page of a portal gives the academy (ADR-0176 §5). Issued by Tasuke Desk, it names a session and nothing else, and it is no token of a customer nor of an agent (golden rule 10). */
export interface PortalTokens {
  issue(sessionId: string, expiresAt: Date): Promise<string>;
  /** Whether a credential says that it is one, before it is verified: a product can never have its issuer. */
  isOne(token: string): boolean;
  /** The id of the session of one that is ours and alive. */
  sessionOf(token: string): Promise<Option<string>>;
}

export interface PortalSecrets {
  /** 256 random bits, for a cookie or an address. */
  next(): string;
  /** What is kept, or told to somebody else, in the place of one: nobody gets the value back from it. */
  digest(value: string): string;
}
