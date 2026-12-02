import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { DomainEvent } from '../../shared/kernel/domain-event.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidMcpGrantDataError, McpGrantTokenRejectedError } from './mcp-grant.errors.js';
import type { McpGrantTokenVerdict } from './mcp-grant.errors.js';
import { isMcpClientId, MCP_SCOPES } from './mcp-oauth-clients.js';
import type { McpOAuthClientId, McpScope } from './mcp-oauth-clients.js';

export const MCP_GRANT_ISSUED = 'mcp.grant-issued';
export const MCP_GRANT_REVOKED = 'mcp.grant-revoked';

/** ADR-0103 §3: the token retired a moment ago is a retry (Claude waits 30 s for a refresh), answered with the same successor; after it, a reuse. */
export const MCP_REFRESH_GRACE_SECONDS = 30;
/** ADR-0103 §3 (decided): a grant whose refresh token is not used for 30 days ends. */
export const MCP_REFRESH_IDLE_SECONDS = 30 * 86_400;
/** ADR-0103 §3 (proposed in the ADR, adopted here): 90 days after the authorization the agent authorizes again. */
export const MCP_GRANT_MAX_SECONDS = 90 * 86_400;
/** Retired hashes remembered per grant, newest last: a refresh every 15 minutes for 90 days is far more, so an older one is unknown, not reuse. */
export const MAX_RETIRED_HASHES = 200;

export const McpGrantRevocationReason = {
  /** A retired refresh token was presented outside the grace window: theft or a bug (ADR-0103 §3). */
  REUSE_DETECTED: 'REUSE_DETECTED',
  /** The authorization code that issued it was presented a second time (ADR-0103 §4, RFC 6749 §4.1.2). */
  CODE_REUSED: 'CODE_REUSED',
  /** The client revoked a token of it (RFC 7009, `/v1/oauth/revoke`). */
  REVOKED_BY_CLIENT: 'REVOKED_BY_CLIENT',
  /** The agent revoked it in «IAs conectadas» (ADR-0103 §7). */
  REVOKED_BY_AGENT: 'REVOKED_BY_AGENT',
  /** The agent authorized the same client again: one grant per agent and client. */
  REPLACED: 'REPLACED',
  /** The organization disabled the client in `mcpClients` (ADR-0103 §6). */
  CLIENT_DISABLED: 'CLIENT_DISABLED',
  /** The provider it was authorized with was disabled or deleted (ADR-0046 §12), or is not usable at a refresh. */
  PROVIDER_DISABLED: 'PROVIDER_DISABLED',
  /** The agent is no longer active, or no longer holds the identity it authorized with. */
  AGENT_UNAVAILABLE: 'AGENT_UNAVAILABLE',
} as const;
export type McpGrantRevocationReason = (typeof McpGrantRevocationReason)[keyof typeof McpGrantRevocationReason];

export interface McpGrantSnapshot {
  id: string;
  version: number;
  agentId: string;
  /** The entry of `mcpClients` that enables it (ADR-0103 §6). */
  mcpClient: McpOAuthClientId;
  /** The client id of the closed list it was issued to (a CIMD URL or the plan B id): a refresh must name the same. */
  clientId: string;
  /** The identity it was authorized with (ADR-0103 §3, Grant): the provider's slug and the subject there. The subject is opaque, possibly personal, never in an event. */
  provider: string;
  subject: string;
  scopes: McpScope[];
  createdAt: Date;
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  /** SHA-256 (hex) of the current refresh token; the token is shown once and kept nowhere. */
  tokenHash: string;
  /** Hashes of the refresh tokens it replaced, oldest first. */
  retiredHashes: string[];
  rotatedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: McpGrantRevocationReason | null;
}

export interface IssueMcpGrantInput {
  readonly agentId: string;
  readonly mcpClient: McpOAuthClientId;
  readonly clientId: string;
  readonly provider: string;
  readonly subject: string;
  readonly scopes: readonly McpScope[];
  readonly tokenHash: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const PROVIDER = /^[a-z][a-z0-9-]{1,31}$/;
const after = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);

/**
 * What an agent authorized an MCP client to do (ADR-0103 §3, §7): one per agent and client, with the identity it was authorized with, its scopes and its refresh
 * token, rotated on every use like the panel session (ADR-0040 §3-§4): presenting a retired one revokes the grant, except the one retired a moment ago, which is a
 * retry and gets the same (derived) successor. Expires 30 days without a refresh and 90 days after the authorization. Its events carry ids, the client, the
 * provider and the reason only (§10: never a token, never the subject). Whether the agent, the client and the provider still allow it is the use case's question.
 */
export class McpGrant extends AggregateRoot<string> {
  private constructor(private state: McpGrantSnapshot) {
    super(state.id, state.version);
  }

  static issue(input: IssueMcpGrantInput, ctx: DomainContext): Result<McpGrant, InvalidMcpGrantDataError> {
    if (!isCanonicalUuid(input.agentId)) return Err(new InvalidMcpGrantDataError('agentId'));
    if (!isMcpClientId(input.clientId)) return Err(new InvalidMcpGrantDataError('clientId'));
    if (!PROVIDER.test(input.provider)) return Err(new InvalidMcpGrantDataError('provider'));
    if (input.subject === '') return Err(new InvalidMcpGrantDataError('subject'));
    if (!SHA256_HEX.test(input.tokenHash)) return Err(new InvalidMcpGrantDataError('tokenHash'));
    const scopes = MCP_SCOPES.filter((scope) => input.scopes.includes(scope));
    if (scopes.length === 0) return Err(new InvalidMcpGrantDataError('scopes'));
    const grant = new McpGrant({
      id: ctx.nextId(),
      version: 0,
      agentId: input.agentId,
      mcpClient: input.mcpClient,
      clientId: input.clientId,
      provider: input.provider,
      subject: input.subject,
      scopes,
      createdAt: ctx.now,
      absoluteExpiresAt: after(ctx.now, MCP_GRANT_MAX_SECONDS),
      idleExpiresAt: after(ctx.now, MCP_REFRESH_IDLE_SECONDS),
      tokenHash: input.tokenHash,
      retiredHashes: [],
      rotatedAt: null,
      revokedAt: null,
      revokedReason: null,
    });
    grant.record(
      eventOf(MCP_GRANT_ISSUED, { type: 'McpGrant', id: grant.id, productId: null }, { grantId: grant.id, agentId: input.agentId, client: input.mcpClient, provider: input.provider, scopes: [...scopes] }, ctx),
    );
    return Ok(grant);
  }

  static fromSnapshot(snapshot: McpGrantSnapshot): McpGrant {
    return new McpGrant({ ...snapshot, scopes: [...snapshot.scopes], retiredHashes: [...snapshot.retiredHashes] });
  }

  /** What `presented` (a refresh token's hash) is for this grant at `now`. Pure: the use case acts on it. */
  verdictFor(presented: string, now: Date): McpGrantTokenVerdict {
    const { state } = this;
    if (state.revokedAt !== null) return 'REVOKED';
    if (presented !== state.tokenHash && !state.retiredHashes.includes(presented)) return 'UNKNOWN';
    if (!this.isLive(now)) return 'EXPIRED';
    if (presented === state.tokenHash) return 'REFRESHABLE';
    const inGrace = state.rotatedAt !== null && now.getTime() - state.rotatedAt.getTime() <= MCP_REFRESH_GRACE_SECONDS * 1000;
    return presented === state.retiredHashes[state.retiredHashes.length - 1] && inGrace ? 'ROTATED_RECENTLY' : 'REUSED';
  }

  /** Not revoked and not expired at `now`. */
  isLive(now: Date): boolean {
    return this.state.revokedAt === null && now < this.state.absoluteExpiresAt && now < this.state.idleExpiresAt;
  }

  /** Retires the current token and installs the next, sliding the idle expiry (never past the absolute one). No event: a refresh is not audited. */
  rotate(presented: string, nextHash: string, ctx: DomainContext): Result<void, McpGrantTokenRejectedError | InvalidMcpGrantDataError> {
    const verdict = this.verdictFor(presented, ctx.now);
    if (verdict !== 'REFRESHABLE') return Err(new McpGrantTokenRejectedError(verdict));
    if (!SHA256_HEX.test(nextHash)) return Err(new InvalidMcpGrantDataError('tokenHash'));
    const retiredHashes = [...this.state.retiredHashes, this.state.tokenHash].slice(-MAX_RETIRED_HASHES);
    const idle = after(ctx.now, MCP_REFRESH_IDLE_SECONDS);
    const idleExpiresAt = idle < this.state.absoluteExpiresAt ? idle : this.state.absoluteExpiresAt;
    this.state = { ...this.state, tokenHash: nextHash, retiredHashes, rotatedAt: ctx.now, idleExpiresAt };
    return Ok(undefined);
  }

  /**
   * A refresh repeated with the token retired a moment ago (its answer was lost, or concurrent retries): the successor is derived from a server secret, so the
   * caller derived the same one; this confirms the current token IS it, inside the grace window. Nothing changes.
   */
  confirmGraceReplay(presented: string, successorHash: string, now: Date): Result<void, McpGrantTokenRejectedError> {
    const verdict = this.verdictFor(presented, now);
    if (verdict !== 'ROTATED_RECENTLY') return Err(new McpGrantTokenRejectedError(verdict));
    return this.state.tokenHash === successorHash ? Ok(undefined) : Err(new McpGrantTokenRejectedError('SUCCESSOR_MISMATCH'));
  }

  /** Idempotent: a revoked grant changes nothing and records nothing. */
  revoke(reason: McpGrantRevocationReason, ctx: DomainContext): void {
    if (this.state.revokedAt !== null) return;
    this.state = { ...this.state, revokedAt: ctx.now, revokedReason: reason };
    this.record(McpGrant.revocationEvent({ grantId: this.id, agentId: this.state.agentId, mcpClient: this.state.mcpClient }, reason, ctx));
  }

  /** The event of a revocation, the same whether one grant was revoked or a repository revoked many at once (a client or a provider disabled). */
  static revocationEvent(grant: { readonly grantId: string; readonly agentId: string; readonly mcpClient: McpOAuthClientId }, reason: McpGrantRevocationReason, ctx: DomainContext): DomainEvent {
    return eventOf(MCP_GRANT_REVOKED, { type: 'McpGrant', id: grant.grantId, productId: null }, { grantId: grant.grantId, agentId: grant.agentId, client: grant.mcpClient, reason }, ctx);
  }

  toSnapshot(): McpGrantSnapshot {
    return { ...this.state, version: this.version, scopes: [...this.state.scopes], retiredHashes: [...this.state.retiredHashes] };
  }
}
