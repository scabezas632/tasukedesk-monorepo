import { DomainError } from '../../shared/kernel/domain-error.js';

/** Why an MCP authorization failed: for the log only, never for the caller (ADR-0103 §8: one generic error). */
export type McpAuthorizationFailureReason =
  | 'UNKNOWN_ORGANIZATION'
  | 'UNSUPPORTED_RESPONSE_TYPE'
  | 'UNKNOWN_CLIENT'
  | 'REDIRECT_URI_NOT_ALLOWED'
  | 'PKCE_REQUIRED'
  | 'RESOURCE_MISMATCH'
  | 'INVALID_SCOPE'
  | 'STATE_REQUIRED'
  | 'CLIENT_DISABLED'
  | 'UNKNOWN_TRANSACTION'
  | 'BROWSER_MISMATCH'
  | 'TRANSACTION_SIGNED_IN'
  | 'TRANSACTION_AWAITING_SIGN_IN'
  | 'SIGN_IN_REFUSED'
  | 'TENANT_MISMATCH'
  | 'CSRF_MISMATCH'
  | 'AGENT_UNAVAILABLE'
  | 'SIGNING_UNAVAILABLE';

/**
 * ADR-0103 §8: every failure inside `/v1/oauth/authorize` and the consent it leads to shows ONE generic error, so nothing tells which check failed (a client
 * that is not enabled, an organization that does not exist, a transaction that expired). The reason is for the log only.
 */
export class McpAuthorizationFailedError extends DomainError {
  readonly code = 'MCP_AUTHORIZATION_FAILED';
  constructor(readonly reason: McpAuthorizationFailureReason) {
    super('The authorization could not be completed; start it again from the AI client');
  }
}
