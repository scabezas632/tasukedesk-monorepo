import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages are constant and name nobody: never a token, an address, a name or an external user id (golden rule 7).

/** Why a customer could not be authenticated. Constants for the server log; the caller only ever sees the generic error. */
export type CustomerAuthenticationFailureReason =
  | 'MISSING_CREDENTIALS'
  | 'INVALID_PRODUCT_KEY'
  | 'UNKNOWN_PRODUCT'
  | 'PRODUCT_NOT_CONFIGURED'
  /** ADR-0116 §2: the widget of a group names it with `group-key`. */
  | 'INVALID_GROUP_KEY'
  | 'UNKNOWN_GROUP'
  | 'GROUP_NOT_CONFIGURED'
  /** A request with both `product-key` and `group-key`: a widget is one or the other. */
  | 'CONFLICTING_KEYS'
  | 'MALFORMED_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'INVALID_CLAIMS'
  /** ADR-0118 §7, §8: a `tasuke_fields` or `tasuke_context` claim that breaks its schema or its caps. */
  | 'INVALID_FIELD_CLAIMS'
  | 'ALGORITHM_NOT_ALLOWED'
  | 'BAD_SIGNATURE'
  | 'UNKNOWN_KEY'
  /** ADR-0176 §5: the token of the page of a portal, somewhere that is not its academy. */
  | 'PORTAL_TOKEN_NOT_ALLOWED'
  /** Its session ended, or it is of the academy of somebody else. */
  | 'PORTAL_SESSION_ENDED';

/**
 * Every failure to authenticate a customer (ADR-0023) answers this one error with a constant message: the caller cannot tell a
 * bad token from an unknown product, a product without a configuration or a token of another audience. The `reason` is for
 * the server log only.
 */
export class CustomerAuthenticationFailedError extends DomainError {
  readonly code = 'CUSTOMER_AUTHENTICATION_FAILED';
  constructor(readonly reason: CustomerAuthenticationFailureReason) {
    super('Authentication failed');
  }
}

/** Why the key set of a product could not be used. Constants for the log: they say what failed, never what was fetched. */
export type CustomerIdentityUnavailableReason = 'JWKS_TIMEOUT' | 'JWKS_FETCH_FAILED' | 'JWKS_INVALID' | 'JWKS_BLOCKED' | 'JWKS_TOO_LARGE';

/**
 * The key set a product configured could not be reached or answered something unusable (timeout, network, 5xx, a document
 * that is not a key set, an address that is not public, a body over the cap). Nothing is wrong with the credential: the caller
 * may retry, so this is a 503, not the opaque 401. `ownerId` (the product's or, for a group's widget, the group's id) and `reason` are for the log; the
 * message names nobody.
 */
export class CustomerIdentityUnavailableError extends DomainError {
  readonly code = 'CUSTOMER_IDENTITY_UNAVAILABLE';
  constructor(
    readonly ownerId: string,
    readonly reason: CustomerIdentityUnavailableReason,
  ) {
    super('The customer identity service is temporarily unavailable');
  }
}

/**
 * ADR-0044: a browser page called a customer route for a product that does not allow its origin. It is refused before anything runs, so the widget of one product cannot
 * be used from the site of another. The message names no origin and no product.
 */
export class OriginNotAllowedError extends DomainError {
  readonly code = 'ORIGIN_NOT_ALLOWED';
  constructor() {
    super('The origin of the page is not allowed for this product');
  }
}
