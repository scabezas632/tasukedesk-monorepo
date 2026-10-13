import type { ChannelPace } from '../../application/ports/slack-threads.js';

/** About one message a second per channel (ADR-0054 §8; Slack's own advice for `chat.postMessage`). */
export const CHANNEL_SLOT_MS = 1_000;
const MAX_CHANNELS = 10_000;

/**
 * The pace of this process: the next free slot of each channel. Each post takes the slot that is due and moves it a second on; a post before its slot waits
 * for it (the scheduler runs the task again then). Per process, so several replicas may together go a little faster: a 429 from Slack is then waited out
 * at its Retry-After, which is the backstop. The table forgets the channels whose slot passed long ago.
 */
export class InMemoryChannelPace implements ChannelPace {
  private readonly next = new Map<string, number>();

  constructor(private readonly slotMs = CHANNEL_SLOT_MS) {}

  reserve(channelId: string, now: Date): Date | undefined {
    const at = now.getTime();
    const due = this.next.get(channelId) ?? 0;
    // A slot is never more than one slot ahead; one further away means the clock went back (an NTP step): it is forgotten rather than waited for.
    if (due > at && due <= at + this.slotMs) return new Date(due);
    this.next.delete(channelId);
    this.next.set(channelId, at + this.slotMs);
    if (this.next.size > MAX_CHANNELS) this.forgetPast(at);
    return undefined;
  }

  private forgetPast(at: number): void {
    for (const [channel, due] of this.next) if (due <= at) this.next.delete(channel);
  }
}
