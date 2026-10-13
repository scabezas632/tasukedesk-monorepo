import type { Clock } from '../../../shared/kernel/clock.js';
import type { SlackChannelDirectory } from '../../application/ports/slack-channels.js';
import type { ChannelAudiences, SlackAudience } from '../../application/ports/slack-threads.js';

/** How long what Slack said of a channel is trusted: a channel shared through Slack Connect is treated as external at most this long after. */
export const CHANNEL_AUDIENCE_TTL_MS = 60_000;
const MAX_CHANNELS = 10_000;

/**
 * `ChannelAudiences` from `conversations.info` (`is_ext_shared`), remembered a minute per channel in this process so that a burst of posts asks Slack once.
 * A channel Slack no longer shows to the bot is external (the post will be refused anyway); a failure of Slack is not remembered and tells nothing.
 */
export class CachedSlackChannelAudiences implements ChannelAudiences {
  private readonly known = new Map<string, { readonly audience: SlackAudience; readonly at: number }>();

  constructor(
    private readonly channels: Pick<SlackChannelDirectory, 'memberChannel'>,
    private readonly clock: Clock,
    private readonly ttlMs = CHANNEL_AUDIENCE_TTL_MS,
  ) {}

  async audienceOf(channelId: string): Promise<SlackAudience | undefined> {
    const now = this.clock.now().getTime();
    const cached = this.known.get(channelId);
    if (cached !== undefined && now - cached.at < this.ttlMs) return cached.audience;
    const found = await this.channels.memberChannel(channelId);
    if (found.isErr()) return undefined;
    const channel = found.unwrap();
    const audience: SlackAudience = channel.isSome() && !channel.unwrap().external ? 'INTERNAL' : 'EXTERNAL';
    if (this.known.size >= MAX_CHANNELS) this.known.clear();
    this.known.set(channelId, { audience, at: now });
    return audience;
  }
}
