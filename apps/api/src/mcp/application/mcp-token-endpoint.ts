import { RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { McpGrant, McpGrantRevocationReason } from '../domain/mcp-grant.js';
import type { McpGrantRepository } from '../domain/mcp-grant.repository.js';
import { mcpOAuthClientOf, scopesWithin } from '../domain/mcp-oauth-clients.js';
import type { McpOAuthClient, McpOAuthClientId, McpScope } from '../domain/mcp-oauth-clients.js';
import { McpTokenRefusedError, McpTokenServerError } from '../domain/mcp-token.errors.js';
import type { OAuthTokenErrorCode } from '../domain/mcp-token.errors.js';
import { pkceVerifierMatches } from './pkce.js';
import type { McpAccessTokenSigner, McpAccessTokenVerifier } from './ports/mcp-access-tokens.js';
import { mcpResourceOf } from './ports/mcp-authorization.js';
import type { McpAuthorizationCodeStore, McpClientEnablement, McpOrganization } from './ports/mcp-authorization.js';
import type { McpRefreshTokens } from './ports/mcp-refresh-tokens.js';

/** The form of `POST /v1/oauth/token` (RFC 6749 §4.1.3, §6; RFC 7636 §4.5; RFC 8707), as the client sent it: nothing is trusted yet. */
export interface McpTokenRequest {
  readonly grantType?: string | undefined;
  readonly clientId?: string | undefined;
  readonly code?: string | undefined;
  readonly codeVerifier?: string | undefined;
  readonly redirectUri?: string | undefined;
  readonly resource?: string | undefined;
  readonly refreshToken?: string | undefined;
  readonly scope?: string | undefined;
}

/** RFC 6749 §5.1, without `token_type` (always Bearer: the controller adds it). */
export interface McpTokenResponse {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly refreshToken: string;
  readonly scope: string;
}

/** Whether the identity a grant was authorized with still allows it (ADR-0103 §3, Revocación inmediata), asked of the identity context. */
export interface McpGrantStanding {
  /** The provider (its slug) is still enabled in the organization (ADR-0046 §12). */
  providerUsable(provider: string): Promise<boolean>;
  /** `agentId` is an ACTIVE agent that still holds the identity `provider` + `subject`. */
  agentHolds(agentId: string, provider: string, subject: string): Promise<boolean>;
}

export interface McpTokenEndpointDeps {
  readonly codes: McpAuthorizationCodeStore;
  readonly grants: McpGrantRepository;
  readonly refreshTokens: McpRefreshTokens;
  /** SHA-256 (hex) of an authorization code, the form its store keeps. */
  readonly digestOf: (value: string) => string;
  readonly clients: McpClientEnablement;
  readonly standing: McpGrantStanding;
  readonly signer: McpAccessTokenSigner;
  readonly verifier: McpAccessTokenVerifier;
  /** ADR-0103 §8: per client and agent at the token endpoint (never per address: Claude's traffic shares one range). */
  readonly limiter: RateLimiter;
  readonly contexts: DomainContextFactory;
  /** Where a revocation that could not be kept is reported (ids and the reason only, never a token). */
  readonly logger: AppLogger;
  /** Plan B (ADR-0103 §5). */
  readonly preRegisteredClaudeClientId?: string;
}

/** A save that lost a race is repeated against what the winner wrote; the second round settles it. A safety net, not a loop. */
const MAX_ROUNDS = 3;

type Refusal = Result<never, McpTokenRefusedError>;
const refused = (error: OAuthTokenErrorCode, reason: string): Refusal => Err(new McpTokenRefusedError(error, reason));
const faulted = (reason: string): Result<never, McpTokenServerError> => Err(new McpTokenServerError(reason));

/** The revocation reason, and the refusal reason, when the standing of a grant no longer allows it. */
type StandingFailure = typeof McpGrantRevocationReason.CLIENT_DISABLED | typeof McpGrantRevocationReason.PROVIDER_DISABLED | typeof McpGrantRevocationReason.AGENT_UNAVAILABLE;

export type McpTokenError = McpTokenRefusedError | McpTokenServerError | RateLimitedError;

/**
 * The token endpoint (ADR-0103 §3, §4): trades an authorization code for a grant (one per agent and client) and its first tokens, and a refresh token for the next
 * ones, rotated like the panel session (ADR-0040 §3-§4). Every refusal is an RFC 6749 error with a reason for the log only. Every exchange reloads the client
 * (`mcpClients`), the provider and the agent; a standing that no longer allows the grant revokes it. Never logs nor records a token, a code or a verifier (§10).
 */
export class McpTokenEndpoint {
  constructor(private readonly deps: McpTokenEndpointDeps) {}

  async exchange(organization: Option<McpOrganization>, request: McpTokenRequest): Promise<Result<McpTokenResponse, McpTokenError>> {
    if (organization.isNone()) return refused('invalid_grant', 'UNKNOWN_ORGANIZATION');
    if (request.grantType === undefined) return refused('invalid_request', 'GRANT_TYPE_MISSING');
    if (request.grantType !== 'authorization_code' && request.grantType !== 'refresh_token') return refused('unsupported_grant_type', 'UNSUPPORTED_GRANT_TYPE');
    const client = this.clientOf(request.clientId);
    if (client.isErr()) return client;
    if (request.resource !== undefined && request.resource !== mcpResourceOf(organization.unwrap().origin)) return refused('invalid_target', 'RESOURCE_MISMATCH');
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: organization.unwrap().tenantId, reason: 'mcp-token-endpoint' } });
    return request.grantType === 'authorization_code' ? this.redeem(organization.unwrap(), client.unwrap(), request, ctx) : this.refresh(organization.unwrap(), client.unwrap(), request, ctx);
  }

  /**
   * RFC 7009: revokes the grant of a refresh or an access token the client presents. The same answer for an unknown token, a token of another client or another
   * organization (§2.2: nothing to tell the caller).
   */
  async revoke(organization: Option<McpOrganization>, request: { readonly token?: string | undefined; readonly clientId?: string | undefined }): Promise<Result<void, McpTokenRefusedError>> {
    if (request.token === undefined || request.token === '') return refused('invalid_request', 'TOKEN_MISSING');
    if (organization.isNone() || request.clientId === undefined) return Ok(undefined);
    const { tenantId, origin } = organization.unwrap();
    const grantId = await this.grantIdOf(request.token, origin);
    if (grantId === undefined) return Ok(undefined);
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'mcp-token-revocation' } });
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const found = await this.deps.grants.findById(grantId);
      if (found.isNone()) return Ok(undefined);
      const grant = found.unwrap();
      if (grant.toSnapshot().clientId !== request.clientId) return Ok(undefined);
      grant.revoke(McpGrantRevocationReason.REVOKED_BY_CLIENT, ctx);
      if ((await this.deps.grants.save(grant)).isOk()) return Ok(undefined);
    }
    // RFC 7009 §2.2: the client is answered the same; whoever runs the installation learns that the grant is still alive.
    this.gaveUp(grantId, McpGrantRevocationReason.REVOKED_BY_CLIENT);
    return Ok(undefined);
  }

  private clientOf(clientId: string | undefined): Result<McpOAuthClient, McpTokenRefusedError> {
    if (clientId === undefined) return refused('invalid_request', 'CLIENT_ID_MISSING');
    const client = mcpOAuthClientOf(clientId, this.deps.preRegisteredClaudeClientId);
    return client === undefined ? refused('invalid_client', 'UNKNOWN_CLIENT') : Ok(client);
  }

  /** RFC 6749 §4.1.3: the code is spent atomically before any check of what it carries (only the rate limit answers before), so every refusal after it leaves it spent; a second presentation revokes what it issued (§4). */
  private async redeem(organization: McpOrganization, client: McpOAuthClient, request: McpTokenRequest, ctx: DomainContext): Promise<Result<McpTokenResponse, McpTokenError>> {
    if (request.code === undefined || request.code === '') return refused('invalid_request', 'CODE_MISSING');
    if (request.codeVerifier === undefined) return refused('invalid_request', 'CODE_VERIFIER_MISSING');
    if (request.redirectUri === undefined) return refused('invalid_request', 'REDIRECT_URI_MISSING');
    const codeHash = this.deps.digestOf(request.code);
    // ADR-0103 §8, per client and agent: counted BEFORE the code is spent, so a refused request leaves it redeemable (a used or unknown code has no agent to count).
    const live = await this.deps.codes.peek(codeHash, ctx.now);
    if (live.isSome()) {
      const budget = await this.deps.limiter.consume(`${live.unwrap().mcpClient}:${live.unwrap().identity.agentId}`);
      if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
    }
    const redemption = await this.deps.codes.redeem(codeHash, ctx.now);
    if (redemption.kind === 'UNKNOWN') return refused('invalid_grant', 'CODE_UNKNOWN');
    if (redemption.kind === 'ALREADY_USED') {
      if (redemption.grantId !== null) await this.revokeById(redemption.grantId, McpGrantRevocationReason.CODE_REUSED, ctx);
      return refused('invalid_grant', 'CODE_REUSED');
    }
    const { code } = redemption;
    if (code.clientId !== client.clientId) return refused('invalid_grant', 'CLIENT_MISMATCH');
    if (code.redirectUri !== request.redirectUri) return refused('invalid_grant', 'REDIRECT_URI_MISMATCH');
    if (code.resource !== mcpResourceOf(organization.origin)) return refused('invalid_target', 'RESOURCE_MISMATCH');
    if (!pkceVerifierMatches(request.codeVerifier, code.codeChallenge)) return refused('invalid_grant', 'PKCE_MISMATCH');
    const { agentId, provider, subject } = code.identity;
    const failure = await this.standingFailure(code.mcpClient, agentId, provider, subject);
    if (failure !== undefined) return refused('invalid_grant', failure);
    const refresh = this.deps.refreshTokens.generate();
    const issued = McpGrant.issue({ agentId, mcpClient: code.mcpClient, clientId: code.clientId, provider, subject, scopes: code.scopes, tokenHash: refresh.hash }, ctx);
    if (issued.isErr()) return faulted('INVALID_GRANT_DATA');
    const grant = issued.unwrap();
    // Signed before anything is kept: without a key nothing is stored, and the code stays spent.
    const access = await this.sign(organization, grant, grant.toSnapshot().scopes);
    if (access.isErr()) return access;
    if (!(await this.replaceWith(grant, ctx))) return faulted('GRANT_CONFLICT');
    // A second presentation of the code that arrived while the grant was being issued is answered here: what the code issued is revoked (§4).
    if ((await this.deps.codes.issued(codeHash, grant.id)).presentedAgain) {
      await this.revokeById(grant.id, McpGrantRevocationReason.CODE_REUSED, ctx);
      return refused('invalid_grant', 'CODE_REUSED');
    }
    return Ok({ ...access.unwrap(), refreshToken: refresh.plaintext, scope: grant.toSnapshot().scopes.join(' ') });
  }

  /**
   * ADR-0103 §3: one grant per agent and client. The previous unrevoked one is revoked (REPLACED) and the new one kept in ONE unit of work, so a lost race leaves
   * the previous grant as it was; it reads again.
   */
  private async replaceWith(grant: McpGrant, ctx: DomainContext): Promise<boolean> {
    const { agentId, mcpClient } = grant.toSnapshot();
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const previous = await this.deps.grants.findUnrevoked(agentId, mcpClient);
      if (previous.isSome()) previous.unwrap().revoke(McpGrantRevocationReason.REPLACED, ctx);
      if ((await this.deps.grants.issue(grant, previous)).isOk()) return true;
    }
    return false;
  }

  /** RFC 6749 §6: rotated on every use; the token retired a moment ago gets the same successor; any other retired one revokes the grant (ADR-0103 §3). */
  private async refresh(organization: McpOrganization, client: McpOAuthClient, request: McpTokenRequest, ctx: DomainContext): Promise<Result<McpTokenResponse, McpTokenError>> {
    if (request.refreshToken === undefined || request.refreshToken === '') return refused('invalid_request', 'REFRESH_TOKEN_MISSING');
    const hash = this.deps.refreshTokens.hashOf(request.refreshToken);
    if (hash === undefined) return refused('invalid_grant', 'REFRESH_TOKEN_UNKNOWN');
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const found = await this.deps.grants.findByTokenHash(hash);
      if (found.isNone()) return refused('invalid_grant', 'REFRESH_TOKEN_UNKNOWN');
      const grant = found.unwrap();
      const snapshot = grant.toSnapshot();
      if (snapshot.clientId !== client.clientId) return refused('invalid_grant', 'CLIENT_MISMATCH');
      // RFC 6749 §6: a scope on a refresh may only narrow what the grant holds; the access token carries it, the grant keeps its scopes for the next refresh.
      const asked = scopesWithin(request.scope);
      if (request.scope !== undefined && (asked === undefined || asked.some((scope) => !snapshot.scopes.includes(scope)))) return refused('invalid_scope', 'INVALID_SCOPE');
      const scopes = request.scope === undefined || asked === undefined ? snapshot.scopes : asked;
      if (round === 1) {
        const budget = await this.deps.limiter.consume(`${snapshot.mcpClient}:${snapshot.agentId}`);
        if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
      }
      const verdict = grant.verdictFor(hash, ctx.now);
      if (verdict === 'UNKNOWN') return refused('invalid_grant', 'REFRESH_TOKEN_UNKNOWN');
      if (verdict === 'REVOKED') return refused('invalid_grant', 'GRANT_REVOKED');
      if (verdict === 'EXPIRED') return refused('invalid_grant', 'GRANT_EXPIRED');
      if (verdict === 'REUSED') {
        grant.revoke(McpGrantRevocationReason.REUSE_DETECTED, ctx);
        if ((await this.deps.grants.save(grant)).isErr()) continue;
        return refused('invalid_grant', 'REUSE_DETECTED');
      }
      const failure = await this.standingFailure(snapshot.mcpClient, snapshot.agentId, snapshot.provider, snapshot.subject);
      if (failure !== undefined) {
        grant.revoke(failure, ctx);
        if ((await this.deps.grants.save(grant)).isErr()) continue;
        return refused('invalid_grant', failure);
      }
      const next = this.deps.refreshTokens.successorOf(grant.id, hash);
      if (verdict === 'ROTATED_RECENTLY') {
        // A retry inside the grace window (Claude waits 30 s): the grant already holds this successor. Nothing changes and nothing is saved.
        if (grant.confirmGraceReplay(hash, next.hash, ctx.now).isErr()) return refused('invalid_grant', 'SUCCESSOR_MISMATCH');
        const replayed = await this.sign(organization, grant, scopes);
        if (replayed.isErr()) return replayed;
        return Ok({ ...replayed.unwrap(), refreshToken: next.plaintext, scope: scopes.join(' ') });
      }
      if (grant.rotate(hash, next.hash, ctx).isErr()) return faulted('ROTATION_REFUSED'); // cannot happen: REFRESHABLE a moment ago, same clock reading
      const access = await this.sign(organization, grant, scopes);
      if (access.isErr()) return access;
      if ((await this.deps.grants.save(grant)).isErr()) continue; // a concurrent refresh rotated it first: the next round finds the token retired a moment ago
      return Ok({ ...access.unwrap(), refreshToken: next.plaintext, scope: scopes.join(' ') });
    }
    return faulted('GRANT_CONFLICT');
  }

  /** The same reload as the MCP guard (ADR-0103 §3): the client enabled, the provider enabled, the agent active with the identity. */
  private async standingFailure(mcpClient: McpOAuthClientId, agentId: string, provider: string, subject: string): Promise<StandingFailure | undefined> {
    if (!(await this.deps.clients.isEnabled(mcpClient))) return McpGrantRevocationReason.CLIENT_DISABLED;
    if (!(await this.deps.standing.providerUsable(provider))) return McpGrantRevocationReason.PROVIDER_DISABLED;
    if (!(await this.deps.standing.agentHolds(agentId, provider, subject))) return McpGrantRevocationReason.AGENT_UNAVAILABLE;
    return undefined;
  }

  /** ADR-0103 §3: issuer the organization's origin, audience its MCP resource, the agent as subject, and `tid`, the client id, the scopes and the grant. */
  private async sign(organization: McpOrganization, grant: McpGrant, scopes: readonly McpScope[]): Promise<Result<{ readonly accessToken: string; readonly expiresIn: number }, McpTokenServerError>> {
    const { agentId, clientId } = grant.toSnapshot();
    const signed = await this.deps.signer.sign({
      issuer: organization.origin,
      audience: mcpResourceOf(organization.origin),
      subject: agentId,
      claims: { tid: organization.tenantId, client_id: clientId, scope: scopes.join(' '), gid: grant.id },
    });
    return signed.isErr() ? faulted('SIGNING_UNAVAILABLE') : Ok(signed.unwrap());
  }

  private async revokeById(grantId: string, reason: McpGrantRevocationReason, ctx: DomainContext): Promise<void> {
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const found = await this.deps.grants.findById(grantId);
      if (found.isNone()) return;
      found.unwrap().revoke(reason, ctx);
      if ((await this.deps.grants.save(found.unwrap())).isOk()) return;
    }
    this.gaveUp(grantId, reason);
  }

  /** A revocation that lost every round of its race: the grant is still alive, so it is an error somebody must see (never silent). */
  private gaveUp(grantId: string, reason: McpGrantRevocationReason): void {
    this.deps.logger.error('mcp_grant_revocation_gave_up', { grantId, reason });
  }

  /** The grant a presented token names: a refresh token by its hash, an access token by its `gid` once it verifies for this organization. */
  private async grantIdOf(token: string, origin: string): Promise<string | undefined> {
    const hash = this.deps.refreshTokens.hashOf(token);
    if (hash !== undefined) {
      const found = await this.deps.grants.findByTokenHash(hash);
      return found.isSome() ? found.unwrap().id : undefined;
    }
    const verified = await this.deps.verifier.verify(token, { issuer: origin, audience: mcpResourceOf(origin) });
    if (verified.isErr()) return undefined;
    const gid = verified.unwrap().claims['gid'];
    return typeof gid === 'string' ? gid : undefined;
  }
}
