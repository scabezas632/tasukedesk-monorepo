import { MCP_OAUTH_SCOPES } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { isCanonicalUuid } from '../../../shared/kernel/uuid.js';
import type { McpAccessTokenVerifier } from '../../application/ports/mcp-access-tokens.js';
import { mcpResourceOf } from '../../application/ports/mcp-authorization.js';
import type { McpOrganization } from '../../application/ports/mcp-authorization.js';
import type { McpGrant } from '../../domain/mcp-grant.js';
import { MCP_TICKETS_SCOPE } from '../../domain/mcp-oauth-clients.js';
import type { McpOAuthClientId } from '../../domain/mcp-oauth-clients.js';
import type { McpCallContext } from '../protocol/mcp-tool.js';

/** The JSON-RPC error codes of the gate: a standard one, and server-defined ones (-32000 to -32099) for what only a gate refuses. */
export const McpOAuthRpcError = { INVALID_REQUEST: -32600, UNAUTHORIZED: -32001, FORBIDDEN: -32003, TOO_MANY_REQUESTS: -32029 } as const;

/** ADR-0103 §4, §8: the Protected Resource Metadata of an organization, at the path its resource inserts (RFC 9728 §3.1). */
export const MCP_PROTECTED_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/v1/mcp';
export const mcpProtectedResourceMetadataOf = (origin: string): string => `${origin}${MCP_PROTECTED_RESOURCE_METADATA_PATH}`;

export interface McpOAuthGateDeps {
  /** ADR-0103 §9: the organization of a host (`ofHost`, which enters its tenant), and the origin a host would be one's without asking whether it exists (`originOf`). */
  readonly organizations: {
    originOf(host: string | undefined): { readonly origin: string } | undefined;
    ofHost(host: string | undefined): Promise<Option<McpOrganization>>;
  };
  readonly verifier: McpAccessTokenVerifier;
  readonly grants: { findById(grantId: string): Promise<Option<McpGrant>> };
  /** Whether the organization in context enabled the client in `mcpClients` (ADR-0103 §6), read now. */
  readonly clients: { isEnabled(client: McpOAuthClientId): Promise<boolean> };
  /** Whether the provider the grant was authorized with is enabled and usable (ADR-0046 §12), read now. */
  readonly providerUsable: (slug: string) => Promise<boolean>;
  /** The ACTIVE agent, with roles and teams from Tasuke (golden rule 9); `undefined` for a deactivated or unknown one. */
  readonly actorOf: (tenantId: TenantId, agentId: string) => Promise<AgentActorRef | undefined>;
  /** ADR-0104 §5: the content scopes the call in a body needs ANY of (`McpToolServer.scopesRequiredBy`); none for anything but a content tool. */
  readonly scopesRequiredBy: (text: string) => readonly string[];
  /** Per agent (ADR-0103 §8). */
  readonly limiter: RateLimiter;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** What the controller hands over: the host the request names, its `Authorization` header and the raw body (absent when over the limit or for GET/DELETE). */
export interface McpOAuthRequest {
  readonly host: string | undefined;
  readonly authorization: string | undefined;
  readonly rawBody: Buffer | undefined;
  readonly tooLarge: boolean;
}

export type McpOAuthRefusal = {
  readonly kind: 'refused';
  readonly status: number;
  readonly id: null;
  readonly error: { readonly code: number; readonly message: string };
  readonly headers: Readonly<Record<string, string>>;
};

export type McpOAuthAuthentication =
  | McpOAuthRefusal
  | { readonly kind: 'unknown-host' }
  | { readonly kind: 'authenticated'; readonly ctx: McpCallContext; readonly agentId: string; readonly metadata: string; readonly who: LogFields };

export type McpOAuthDecision = McpOAuthRefusal | { readonly kind: 'unknown-host' } | { readonly kind: 'admitted'; readonly text: string; readonly ctx: McpCallContext };

/**
 * The scopes the 401 challenge names: `mcp:tickets` and every content scope of this build (ADR-0104 §5), so the first consent asks for the content scopes. One
 * fixed list for every organization, never what it allowed: the uniform 401 of ADR-0103 §8 reveals neither which organizations exist nor what they enabled.
 */
const CHALLENGE_SCOPES = MCP_OAUTH_SCOPES.join(' ');

/** RFC 6750 §2.1: `Bearer` (any letter case) and the token, nothing else. */
const BEARER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

const refused = (status: number, code: number, message: string, headers: Readonly<Record<string, string>> = {}): McpOAuthRefusal => ({ kind: 'refused', status, id: null, error: { code, message }, headers });

/**
 * The OAuth gate of `POST /v1/mcp` (ADR-0103 §3, §4, §8, §9): it only identifies, then the common tool layer answers (golden rule 3). On every call, in this order,
 * the first failure answers and nothing runs:
 * 1. **Organization:** from the host (§9). A host that can be no organization's is an unknown route (404, like the metadata).
 * 2. **Token:** a bearer MCP access token signed by the organization's key ring, with its issuer (the origin) and its audience (`<origin>/v1/mcp`): a panel
 *    (`tasuke-api`), bridge (`tasuke-agent`) or customer (`tasuke-contact`) token never verifies (golden rule 10), nor one of another organization.
 * 3. **Reload** (§3, Revocación inmediata): the grant (not revoked, not expired, of the token's agent and client id), the client (enabled in `mcpClients`),
 *    the provider it was authorized with (usable) and the agent (active, roles and teams from Tasuke). Steps 1 to 3 fail with ONE answer: 401 with the
 *    Protected Resource Metadata (§8), whatever the reason, so nothing tells which organizations exist or what they enabled.
 * 4. **Scope:** `mcp:tickets`, else 403 `insufficient_scope` naming it (§3).
 * 5. **Rate:** per agent (429 with when to come back).
 * 6. **Size:** a body over the limit is refused before anything parses it (413).
 * 7. **Content scope** (ADR-0104 §5, §6): a call of a content tool (`get_ticket_conversation`), or a search with ticket data filters, needs ANY of its scopes besides `mcp:tickets`, else 403
 *    `insufficient_scope` naming them all, so the client asks for them in a new consent (ADR-0103 §3: turning content on never widens an existing grant). The
 *    scopes ride on to the tools in `McpCallContext`, which keep only the kinds a scope of the token names.
 * Logs carry the code, the reason and ids, plus the client id once a grant vouched for it (§10); never the token.
 */
export class McpOAuthGate {
  constructor(private readonly deps: McpOAuthGateDeps) {}

  async admit(request: McpOAuthRequest): Promise<McpOAuthDecision> {
    const authenticated = await this.authenticate(request);
    if (authenticated.kind !== 'authenticated') return authenticated;
    if (request.tooLarge || request.rawBody === undefined) {
      this.refusal('BODY_TOO_LARGE', { tenantId: authenticated.ctx.actor.tenantId, actorId: authenticated.agentId });
      return refused(413, McpOAuthRpcError.INVALID_REQUEST, 'Request too large');
    }
    const text = request.rawBody.toString('utf8');
    const required = this.deps.scopesRequiredBy(text);
    const scopes = authenticated.ctx.scopes ?? [];
    if (required.length > 0 && !required.some((scope) => scopes.includes(scope))) return this.insufficientScope(required, authenticated.metadata, authenticated.who);
    return { kind: 'admitted', text, ctx: authenticated.ctx };
  }

  /** Steps 1 to 5, for every method: GET and DELETE carry no body and answer 405 once authenticated. */
  async authenticate(request: McpOAuthRequest): Promise<McpOAuthAuthentication> {
    const named = this.deps.organizations.originOf(request.host);
    if (named === undefined) return { kind: 'unknown-host' };
    const metadata = mcpProtectedResourceMetadataOf(named.origin);
    const unauthorized = (code: string, fields: LogFields = {}): McpOAuthRefusal => {
      this.refusal(code, fields);
      return refused(401, McpOAuthRpcError.UNAUTHORIZED, 'Unauthorized', { 'WWW-Authenticate': `Bearer resource_metadata="${metadata}", scope="${CHALLENGE_SCOPES}"` });
    };

    const token = BEARER.exec(request.authorization ?? '')?.[1];
    if (token === undefined) return unauthorized('TOKEN_MISSING');
    const found = await this.deps.organizations.ofHost(request.host);
    if (found.isNone()) return unauthorized('ORGANIZATION_UNKNOWN');
    const organization = found.unwrap();
    const { tenantId } = organization;
    const verified = await this.deps.verifier.verify(token, { issuer: organization.origin, audience: mcpResourceOf(organization.origin) });
    if (verified.isErr()) return unauthorized('TOKEN_INVALID', { tenantId, reason: verified.unwrapErr().reason });
    const { subject, claims } = verified.unwrap();
    const grantId = claims['gid'];
    if (claims['tid'] !== tenantId || typeof grantId !== 'string' || !isCanonicalUuid(grantId)) return unauthorized('TOKEN_INVALID', { tenantId, reason: 'INVALID_CLAIMS' });

    const loaded = await this.deps.grants.findById(grantId);
    if (loaded.isNone()) return unauthorized('GRANT_UNKNOWN', { tenantId });
    const grant = loaded.unwrap().toSnapshot();
    if (grant.agentId !== subject || grant.clientId !== claims['client_id']) return unauthorized('GRANT_MISMATCH', { tenantId });
    const who: LogFields = { tenantId, client: grant.mcpClient, clientId: grant.clientId, actorId: grant.agentId };
    if (!loaded.unwrap().isLive(this.deps.clock.now())) return unauthorized(grant.revokedAt === null ? 'GRANT_EXPIRED' : 'GRANT_REVOKED', who);
    if (!(await this.deps.clients.isEnabled(grant.mcpClient))) return unauthorized('CLIENT_DISABLED', who);
    if (!(await this.deps.providerUsable(grant.provider))) return unauthorized('PROVIDER_DISABLED', { ...who, provider: grant.provider });
    const actor = await this.deps.actorOf(tenantId, grant.agentId);
    if (actor === undefined) return unauthorized('AGENT_UNAVAILABLE', who);

    const scopes = typeof claims['scope'] === 'string' ? claims['scope'].split(' ').filter((scope) => scope !== '') : [];
    if (!scopes.includes(MCP_TICKETS_SCOPE)) return this.insufficientScope([MCP_TICKETS_SCOPE], metadata, who);
    const rate = await this.deps.limiter.consume(`mcp-oauth:${tenantId}:${actor.agentId}`);
    if (!rate.allowed) {
      this.refusal('RATE_LIMITED', who);
      return refused(429, McpOAuthRpcError.TOO_MANY_REQUESTS, 'Too many requests', { 'Retry-After': String(rate.retryAfterSeconds) });
    }
    return { kind: 'authenticated', ctx: { actor: { ...actor, viaMcpClient: grant.mcpClient }, client: grant.mcpClient, panelUrl: organization.origin, scopes }, agentId: actor.agentId, metadata, who };
  }

  /** ADR-0103 §3: 403 `insufficient_scope` naming the scopes the call needs (RFC 6750 §3.1), with where the metadata is. */
  private insufficientScope(needed: readonly string[], metadata: string, who: LogFields): McpOAuthRefusal {
    this.refusal('INSUFFICIENT_SCOPE', who);
    return refused(403, McpOAuthRpcError.FORBIDDEN, 'Insufficient scope', {
      'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${needed.join(' ')}", resource_metadata="${metadata}"`,
    });
  }

  private refusal(code: string, fields: LogFields): void {
    this.deps.logger.info('mcp_oauth_refused', { code, ...fields });
  }
}
