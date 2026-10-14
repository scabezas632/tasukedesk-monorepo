import type { Clock } from '../../../shared/kernel/clock.js';
import { SlackNotConnectedError } from '../../domain/slack.errors.js';
import type { SlackChannelDirectory } from '../../application/ports/slack-channels.js';
import type { ChannelAudiences, SlackAudience } from '../../application/ports/slack-threads.js';

/** How long what Slack said of a channel is trusted: a channel shared through Slack Connect is treated as external at most this long after. */
export const CHANNEL_AUDIENCE_TTL_MS = 60_000;
const MAX_CHANNELS = 10_000;

/**
 * `ChannelAudiences` from `conversations.info` (`is_ext_shared`), remembered a minute per workspace and channel in this process so that a burst of posts asks
 * Slack once; an app connected to another workspace asks again. A channel Slack no longer shows to the bot, or a token Slack refuses, is external (the post
 * will be refused anyway, and no retry fixes it); a fault of Slack (or a 429) is not remembered and tells nothing, so the update is retried.
 */
export class CachedSlackChannelAudiences implements ChannelAudiences {
  private readonly known = new Map<string, { readonly audience: SlackAudience; readonly at: number }>();

  constructor(
    private readonly channels: Pick<SlackChannelDirectory, 'memberChannel'>,
    private readonly clock: Clock,
    /** The connected workspace (its team id): what Slack said of a channel id holds for that workspace only. */
    private readonly workspace: () => string | undefined,
    private readonly ttlMs = CHANNEL_AUDIENCE_TTL_MS,
  ) {}

  async audienceOf(channelId: string): Promise<SlackAudience | undefined> {
    const now = this.clock.now().getTime();
    const key = `${this.workspace() ?? ''}:${channelId}`;
    const cached = this.known.get(key);
    if (cached !== undefined && now - cached.at < this.ttlMs) return cached.audience;
    const found = await this.channels.memberChannel(channelId);
    if (found.isErr()) return found.unwrapErr() instanceof SlackNotConnectedError ? 'EXTERNAL' : undefined;
    const channel = found.unwrap();
    const audience: SlackAudience = channel.isSome() && !channel.unwrap().external ? 'INTERNAL' : 'EXTERNAL';
    if (this.known.size >= MAX_CHANNELS) this.known.clear();
    this.known.set(key, { audience, at: now });
    return audience;
  }
}
