import type { Result } from '../../../shared/kernel/result.js';
import type { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';

/**
 * Whose customer identity a configuration is: a product's or, for a group's widget (ADR-0116 §2), a group's. A group id is never called a product id, and an owner
 * names exactly one of the two (the other is `never`), so the id that is present says which it is.
 */
export type CustomerIdentityOwner = { readonly productId: string; readonly groupId?: never } | { readonly groupId: string; readonly productId?: never };

/** How a product (or a product group) proves who its customers are (ADR-0023), as the contacts context needs it. The products context owns where it comes from. */
export interface CustomerIdentityConfig {
  /** The product or the group whose identity this is: for the log only, never a scope. */
  readonly owner: CustomerIdentityOwner;
  readonly issuer: string;
  /** Where the product publishes its key set, or `null` when it configured its keys instead (`publicKeys`). One source or the other, never both. */
  readonly jwksUri: string | null;
  /** The public keys the product configured (JWK, public members only), empty when it publishes a key set. */
  readonly publicKeys: readonly CustomerPublicJwk[];
  readonly algorithms: readonly string[];
  /** ADR-0044: the origins whose pages may call the customer routes for this product (normalized, lower case). Empty: none. */
  readonly allowedOrigins: readonly string[];
}

/** A configured public key as the verifier needs it: a public JWK. */
export interface CustomerPublicJwk {
  readonly kid: string;
  readonly kty: string;
  readonly crv?: string;
  readonly x?: string;
  readonly y?: string;
  readonly n?: string;
  readonly e?: string;
}

/** What a verified customer token says. Personal data: it goes to the contact and nowhere else, never to a log or a span. */
export interface CustomerTokenClaims {
  /** The `sub`: the product's own id for its user. */
  readonly externalUserId: string;
  readonly email: string;
  readonly displayName: string;
  /** The optional `company` claim: the NAME of a company, matched against the registry; never creates one. */
  readonly companyName?: string;
  /** True only when the product sent `companyScope: true`: the customer follows their company. Today it opens the progress of its training (ADR-0170 §10) and no ticket of anybody else. */
  readonly companyScope: boolean;
  /** ADR-0118 §7, §8: the options and context the product signed, present only when the token carries one of the claims. Never part of the contact. */
  readonly tokenData?: CustomerTokenData;
}

/** ADR-0118 §7: one option a product signed for a HOST field. */
export interface HostFieldOption {
  readonly value: string;
  readonly label: string;
}

/**
 * ADR-0118 §7, §8: what a verified customer token says besides who the customer is, keyed by catalog field `key` (flat, also in a group's token: ADR-0116, Q3).
 * Data, never authorization (golden rule 9): it never changes the `ActorRef` and is never stored on the contact; it is valid while the token is.
 */
export interface CustomerTokenData {
  /** `tasuke_fields`: the options of each HOST field. */
  readonly fieldOptions: Readonly<Record<string, readonly HostFieldOption[]>>;
  /** `tasuke_context`: the value of each `trust: TOKEN` CONTEXT field. */
  readonly context: Readonly<Record<string, string | number>>;
}

/** The data of a token that carries neither claim. */
export const EMPTY_CUSTOMER_TOKEN_DATA: CustomerTokenData = Object.freeze({ fieldOptions: Object.freeze({}), context: Object.freeze({}) });

/**
 * Verifies a customer token with the keys and issuer of THE PRODUCT it was presented for (ADR-0023, golden rule 10): the
 * signature, the issuer, the audience `tasuke-contact`, the expiry and a short lifetime, and the claims a contact is made of.
 * A bad credential is `CustomerAuthenticationFailedError`; a product whose key set cannot be used is `CustomerIdentityUnavailableError`.
 */
export interface CustomerTokenVerifier {
  verify(token: string, config: CustomerIdentityConfig): Promise<Result<CustomerTokenClaims, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>>;
}
