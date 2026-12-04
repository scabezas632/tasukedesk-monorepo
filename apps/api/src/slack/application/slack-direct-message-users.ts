import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { SlackUserLookup, SlackUsersByEmail } from './ports/slack-users.js';

export interface SlackDirectMessageUsersOptions {
  /** How long an answer is trusted before Slack is asked again. */
  readonly ttlMs: number;
  /** How many answers are kept at most; the oldest goes first. */
  readonly maxEntries: number;
}

/** Ten minutes, like the Slack user directory (ADR-0054 §5): a user who joined the workspace, or left it, is found again within them. */
export const DEFAULT_SLACK_DIRECT_MESSAGE_USERS_OPTIONS: SlackDirectMessageUsersOptions = { ttlMs: 10 * 60_000, maxEntries: 1000 };

/**
 * ADR-0140 §3: the Slack user an agent's e-mail names, for their direct messages. Answers (found or not) are cached per organization and e-mail for `ttlMs` in a bounded
 * table, so a burst of notices asks Slack once; an `UNAVAILABLE` answer is never kept (nothing was decided: the next call asks again). The e-mail is personal data: it
 * only keys this table, in memory, and is never logged.
 */
export class SlackDirectMessageUsers {
  private readonly cache = new Map<string, { readonly lookup: SlackUserLookup; readonly expiresAt: number }>();

  constructor(
    private readonly slack: SlackUsersByEmail,
    private readonly clock: Clock,
    private readonly options: SlackDirectMessageUsersOptions = DEFAULT_SLACK_DIRECT_MESSAGE_USERS_OPTIONS,
  ) {}

  /** `tenantId` is the organization the work runs in: it keys the cache so two organizations never share an answer. */
  async userOf(tenantId: TenantId, email: string): Promise<SlackUserLookup> {
    const address = email.trim().toLowerCase();
    const key = `${tenantId}:${address}`;
    const now = this.clock.now().getTime();
    const cached = this.cache.get(key);
    if (cached !== undefined && cached.expiresAt > now) return cached.lookup;
    this.cache.delete(key);
    const lookup = await this.slack.userOfEmail(address);
    if (lookup.status !== 'UNAVAILABLE') this.remember(key, lookup, now);
    return lookup;
  }

  size(): number {
    return this.cache.size;
  }

  private remember(key: string, lookup: SlackUserLookup, now: number): void {
    this.cache.set(key, { lookup, expiresAt: now + this.options.ttlMs });
    while (this.cache.size > this.options.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
