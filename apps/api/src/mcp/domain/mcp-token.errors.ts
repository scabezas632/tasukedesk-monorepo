import { DomainError } from '../../shared/kernel/domain-error.js';

/** The refusals of the token and revocation endpoints (RFC 6749 §5.2, RFC 8707 §2 `invalid_target`). A fault of the server is `McpTokenServerError`. */
export type OAuthTokenErrorCode = 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_scope' | 'invalid_target';

/**
 * The token endpoint refused (ADR-0103 §4): `error` is what the client reads (an RFC 6749 error, never a Problem); `reason` is for the log only, so the caller cannot
 * tell an unknown code from a spent, expired or revoked one.
 */
export class McpTokenRefusedError extends DomainError {
  readonly code = 'MCP_TOKEN_REFUSED';
  constructor(
    readonly error: OAuthTokenErrorCode,
    readonly reason: string,
  ) {
    super('The token request was refused');
  }
}

/**
 * The token endpoint could not answer because of the server, not the request (RFC 6749 §5.2 `server_error`, a 500): no key to sign with, a grant that could not
 * be kept, data the server built wrong. Its own class, so a fault is never mapped to the 400 of a refusal. `reason` is for the log only.
 */
export class McpTokenServerError extends DomainError {
  readonly code = 'MCP_TOKEN_SERVER_ERROR';
  constructor(readonly reason: string) {
    super('The token request could not be answered');
  }
}

/** The MCP signing key could not be opened (the master key changed or the sealed key is damaged): no token is signed, and the caller answers a controlled error. */
export class McpSigningKeyUnavailableError extends DomainError {
  readonly code = 'MCP_SIGNING_KEY_UNAVAILABLE';
  constructor() {
    super('The MCP signing key is not available');
  }
}
