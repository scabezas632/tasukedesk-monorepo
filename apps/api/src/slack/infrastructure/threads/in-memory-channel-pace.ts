import type { ChannelPace } from '../../application/ports/slack-threads.js';

/** About one message a second per channel (ADR-0054 §8; Slack's own advice for `chat.postMessage`). */
export const CHANNEL_SLOT_MS = 1_000;
const MAX_CHANNELS = 10_000;
/** A reserved slot whose post never came back for it this long after is let go. */
const ABANDONED_AFTER_MS = 60_000;

interface Channel {
  /** The next free slot. */
  next: number;
  /** The slot handed out to each post that waits for it, by who holds it. */
  readonly reserved: Map<string, number>;
}

/**
 * The pace of this process: the next free slot of each channel. A post that is due takes the slot and moves it a second on; a post before its slot is handed
 * the next free one, which is taken for it at once (the scheduler runs its task again then, and that run posts in it). So a burst of N posts to one channel
 * is spread one per second and runs N times, never N waking at the same instant to compete for one slot. Per process, so several replicas may together go
 * a little faster: a 429 from Slack is then waited out at its Retry-After, which is the backstop. The table forgets the channels whose slot passed long ago.
 */
export class InMemoryChannelPace implements ChannelPace {
  private readonly channels = new Map<string, Channel>();

  constructor(
    private readonly slotMs = CHANNEL_SLOT_MS,
    private readonly maxChannels = MAX_CHANNELS,
  ) {}

  reserve(channelId: string, now: Date, holder: string): Date | undefined {
    const at = now.getTime();
    const channel = this.channels.get(channelId) ?? { next: 0, reserved: new Map<string, number>() };
    for (const [who, slot] of channel.reserved) if (slot + ABANDONED_AFTER_MS < at) channel.reserved.delete(who);
    // No slot can lie further than the posts already waiting make it; one further away means the clock went back (an NTP step): it is forgotten.
    const horizon = at + this.slotMs * (channel.reserved.size + 1);
    if (channel.next > horizon) {
      channel.next = 0;
      channel.reserved.clear();
    }
    const mine = channel.reserved.get(holder);
    let wait: number | undefined;
    if (mine !== undefined) {
      if (mine > at) wait = mine;
      else channel.reserved.delete(holder);
    } else {
      const slot = Math.max(at, channel.next);
      channel.next = slot + this.slotMs;
      if (slot > at) {
        channel.reserved.set(holder, slot);
        wait = slot;
      }
    }
    this.channels.delete(channelId);
    this.channels.set(channelId, channel);
    if (this.channels.size > this.maxChannels) this.forgetPast(at);
    return wait === undefined ? undefined : new Date(wait);
  }

  /** How many channels it keeps (for tests of its bound). */
  size(): number {
    return this.channels.size;
  }

  private forgetPast(at: number): void {
    for (const [id, channel] of this.channels) if (channel.next <= at && channel.reserved.size === 0) this.channels.delete(id);
  }
}
