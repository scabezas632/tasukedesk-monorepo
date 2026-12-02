import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { PersonalAccessTokenNotAllowedError } from '../../identity/domain/personal-access-token.errors.js';
import { isPersonalAccessTokenActor } from '../../shared/kernel/actor-ref.js';
import { McpGrantRevocationReason } from '../domain/mcp-grant.js';
import { McpGrantNotFoundError } from '../domain/mcp-grant.errors.js';
import type { McpGrantRepository } from '../domain/mcp-grant.repository.js';
import { MCP_OAUTH_CLIENTS } from '../domain/mcp-oauth-clients.js';
import type { McpOAuthClientId } from '../domain/mcp-oauth-clients.js';

/** One row of «IAs conectadas» (ADR-0103 §7): never the provider's subject, a token or a hash. */
export interface OwnMcpGrant {
  readonly grantId: string;
  readonly client: McpOAuthClientId;
  /** The `client_name` of the closed list's entry (Claude, Claude Code, ChatGPT, Antigravity, Cursor, Gemini CLI, mcp-remote); plan B's pre-registered id is the Claude web entry. */
  readonly clientName: string;
  readonly connectedAt: Date;
  /** The client's last refresh (it renews its 15-minute access token only while it is used); `null` before the first one. */
  readonly lastActiveAt: Date | null;
}

/**
 * The name of a grant's client entry. Plan B's pre-registered id (ADR-0103 §5) is no entry of the list: it is the Claude web entry, so a Claude grant under an
 * unlisted id is «Claude». A grant of another client under an unlisted id (an entry removed from the list later) is named for its `mcpClient`, never «Claude».
 */
const CLIENT_NAMES: Readonly<Record<McpOAuthClientId, string>> = { claude: 'Claude', chatgpt: 'ChatGPT', cursor: 'Cursor', gemini: 'Gemini', 'mcp-remote': 'mcp-remote' };
const nameOf = (clientId: string, mcpClient: McpOAuthClientId): string => MCP_OAUTH_CLIENTS.find((entry) => entry.clientId === clientId)?.clientName ?? CLIENT_NAMES[mcpClient];

/**
 * ADR-0103 §7, «IAs conectadas»: the OAuth grants of the agent who asks, live ones only (not revoked, not expired), newest first. Slackbot is never listed: it has
 * no grant per agent (its identity comes from Slack, ADR-0077 §5). Only one's own: the actor is the filter, never a parameter. A request that came through a personal
 * access token is refused (ADR-0131 §5).
 */
export class ListOwnMcpGrants {
  constructor(
    private readonly grants: McpGrantRepository,
    private readonly clock: Clock,
  ) {}

  async execute(command: { readonly actor: AgentActorRef }): Promise<Result<OwnMcpGrant[], PersonalAccessTokenNotAllowedError>> {
    if (isPersonalAccessTokenActor(command.actor)) return Err(new PersonalAccessTokenNotAllowedError()); // ADR-0131 §5: the panel does this, not a token
    const now = this.clock.now();
    const live = (await this.grants.listUnrevokedOf(command.actor.agentId)).filter((grant) => grant.isLive(now));
    return Ok(
      live.map((grant) => {
        const { id, mcpClient, clientId, createdAt, rotatedAt } = grant.toSnapshot();
        return { grantId: id, client: mcpClient, clientName: nameOf(clientId, mcpClient), connectedAt: createdAt, lastActiveAt: rotatedAt };
      }),
    );
  }
}

/** A refresh rotating the grant at the same moment wins a save; reading it again and revoking settles it in a try or two. */
const ATTEMPTS = 3;

/**
 * ADR-0103 §3, §7: the agent revokes one of their own grants. At once: its refresh tokens die with it (every one of them answers `invalid_grant`) and the gate
 * of `/v1/mcp`, which reloads the grant on every call, refuses the next call. Another agent's grant, an unknown, already revoked or expired one (it is no longer listed)
 * and a value that is not an id are the same `McpGrantNotFoundError` (a policy denial looks like "not found", ADR-0077 §2), and nothing changes.
 */
export class RevokeOwnMcpGrant {
  constructor(
    private readonly grants: McpGrantRepository,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: { readonly actor: AgentActorRef; readonly grantId: string }): Promise<Result<void, McpGrantNotFoundError | ConcurrencyError | PersonalAccessTokenNotAllowedError>> {
    if (isPersonalAccessTokenActor(command.actor)) return Err(new PersonalAccessTokenNotAllowedError()); // ADR-0131 §5: a leaked token cannot cut an AI's access either
    const grantId = canonicalUuid(command.grantId);
    if (grantId === undefined) return Err(new McpGrantNotFoundError());
    for (let attempt = 1; ; attempt += 1) {
      const found = await this.grants.findById(grantId);
      if (found.isNone()) return Err(new McpGrantNotFoundError());
      const grant = found.unwrap();
      const ctx = this.contexts.create({ actor: command.actor });
      if (grant.toSnapshot().agentId !== command.actor.agentId || !grant.isLive(ctx.now)) return Err(new McpGrantNotFoundError());
      grant.revoke(McpGrantRevocationReason.REVOKED_BY_AGENT, ctx);
      const saved = await this.grants.save(grant);
      if (saved.isOk()) return Ok(undefined);
      if (!(saved.unwrapErr() instanceof ConcurrencyError) || attempt === ATTEMPTS) return saved;
    }
  }
}
