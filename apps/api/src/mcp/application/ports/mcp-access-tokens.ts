import type { AuthenticationFailedError } from '../../../identity/domain/identity.errors.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { McpSigningKeyUnavailableError } from '../../domain/mcp-token.errors.js';

/** What an MCP access token says (ADR-0103 §3): the issuer and audience of the organization, the agent, and the private claims of the grant (`tid`, client id, scopes). */
export interface McpAccessTokenContent {
  readonly issuer: string;
  readonly audience: string;
  readonly subject: string;
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface IssuedMcpAccessToken {
  readonly accessToken: string;
  readonly expiresIn: number;
}

export interface VerifiedMcpAccessToken {
  /** The key it was signed with: safe to log. */
  readonly kid: string;
  readonly subject: string;
  /** Every claim of the token, registered ones included. */
  readonly claims: Readonly<Record<string, unknown>>;
}

/**
 * Signs an MCP access token (`typ: at+jwt`, RFC 9068) with the key ring of the organization of the context, creating it on first use. Refused without a master key,
 * and when the signing key cannot be opened: always a typed refusal, never a throw.
 */
export interface McpAccessTokenSigner {
  sign(content: McpAccessTokenContent): Promise<Result<IssuedMcpAccessToken, SecretSealingNotConfiguredError | McpSigningKeyUnavailableError>>;
}

/**
 * Verifies an MCP access token against the key ring of the organization of the context, its issuer and its audience. Every refusal is the one
 * `AuthenticationFailedError`; its `reason` is for the log only.
 */
export interface McpAccessTokenVerifier {
  verify(token: string, expected: { readonly issuer: string; readonly audience: string }): Promise<Result<VerifiedMcpAccessToken, AuthenticationFailedError>>;
}
