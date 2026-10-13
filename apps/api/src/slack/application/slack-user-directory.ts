import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ActiveAgentsByEmail, SlackUserProfiles } from './ports/slack-users.js';

export interface SlackUserDirectoryOptions {
  /** How long a mapping is trusted before Slack and the directory are asked again. */
  readonly ttlMs: number;
  /** How many mappings are kept at most; the oldest goes first. */
  readonly maxEntries: number;
}

/** Ten minutes: a deactivated agent, or a Slack user whose e-mail changed, is mapped again within them (ADR-0054 §5, docs/09). */
export const DEFAULT_SLACK_USER_DIRECTORY_OPTIONS: SlackUserDirectoryOptions = { ttlMs: 10 * 60_000, maxEntries: 1000 };

/**
 * ADR-0054 §5: maps the Slack user who acts to an active agent of the organization by the e-mail Slack gives (`users.info`). Unmapped (no e-mail, no agent,
 * a deactivated one, an e-mail several agents share) is `null`: the adapter refuses the action with an ephemeral message (golden rule 3). Roles and teams
 * never come from Slack (golden rule 9): this answers an agent id only, and the use case loads the rest. Mappings, unmapped ones included, are cached per
 * organization for `ttlMs` in a bounded table; a Slack that cannot be asked maps nobody and is asked again next time. Used by SP-19's inbound translator.
 */
export class SlackUserDirectory {
  private readonly cache = new Map<string, { readonly agentId: string | null; readonly expiresAt: number }>();

  constructor(
    private readonly profiles: SlackUserProfiles,
    private readonly agents: ActiveAgentsByEmail,
    private readonly clock: Clock,
    private readonly options: SlackUserDirectoryOptions = DEFAULT_SLACK_USER_DIRECTORY_OPTIONS,
  ) {}

  /** `tenantId` is the organization the work runs in (the agent lookup reads it from the context): it keys the cache so two organizations never share an answer. */
  async agentIdOf(tenantId: TenantId, slackUserId: string): Promise<string | null> {
    const key = `${tenantId}:${slackUserId}`;
    const now = this.clock.now().getTime();
    const cached = this.cache.get(key);
    if (cached !== undefined && cached.expiresAt > now) return cached.agentId;
    this.cache.delete(key);
    const email = await this.profiles.emailOf(slackUserId);
    if (email.isErr()) return null;
    const address = email.unwrap()?.trim().toLowerCase();
    const agentId = address === undefined || address === '' ? null : ((await this.agents.activeAgentIdByEmail(address)) ?? null);
    this.remember(key, agentId, now);
    return agentId;
  }

  size(): number {
    return this.cache.size;
  }

  private remember(key: string, agentId: string | null, now: number): void {
    this.cache.set(key, { agentId, expiresAt: now + this.options.ttlMs });
    while (this.cache.size > this.options.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
