import { DomainError } from '../../shared/kernel/domain-error.js';

/** The error codes of the token and revocation endpoints (RFC 6749 §5.2, RFC 8707 §2 `invalid_target`, `server_error` for a fault of the server). */
export type OAuthTokenErrorCode = 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_scope' | 'invalid_target' | 'server_error';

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

/** The MCP signing key could not be opened (the master key changed or the sealed key is damaged): no token is signed, and the caller answers a controlled error. */
export class McpSigningKeyUnavailableError extends DomainError {
  readonly code = 'MCP_SIGNING_KEY_UNAVAILABLE';
  constructor() {
    super('The MCP signing key is not available');
  }
}
