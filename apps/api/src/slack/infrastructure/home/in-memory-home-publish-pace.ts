import type { HomePublishPace } from '../../application/ports/slack-home.js';

/** About one `views.publish` a second per installation: well below Slack's tier 4 (100+ a minute), so openings and Refresh keep room. */
export const HOME_PUBLISH_SLOT_MS = 1_000;
const MAX_INSTALLATIONS = 1_000;
/** A reserved slot whose publication never came back for it this long after is let go. */
const ABANDONED_AFTER_MS = 60_000;
/** An instant this far before the latest one seen means the clock went back (an NTP step), not two runs a moment apart. */
const CLOCK_STEP_MS = 5_000;

interface Lane {
  /** The next free slot. */
  next: number;
  /** Nothing queued goes before this instant (Slack's Retry-After). */
  pausedUntil: number;
  /** The slot handed out to each queued publication that waits for it, by who holds it. */
  readonly reserved: Map<string, number>;
  /** The latest instant it was asked at. */
  seen: number;
}

/**
 * `HomePublishPace` of this process, like the pace of a thread's channel (`InMemoryChannelPace`): a queued publication that is due takes the slot and moves it
 * a second on; one before its slot is handed the next free one, kept for it, so a burst runs once per publication. An opening or a Refresh never waits: it
 * takes the next slot, so the queued ones come after it. A 429 holds the queued ones until its Retry-After. Per process, so several replicas may together go
 * a little faster; Slack's 429, waited out at its Retry-After, is the backstop.
 */
export class InMemoryHomePublishPace implements HomePublishPace {
  private readonly lanes = new Map<string, Lane>();

  constructor(private readonly slotMs = HOME_PUBLISH_SLOT_MS) {}

  reserve(installation: string, now: Date, holder: string): Date | undefined {
    const at = now.getTime();
    const lane = this.laneOf(installation, at);
    const mine = lane.reserved.get(holder);
    if (mine !== undefined && mine > at) return new Date(mine);
    if (mine !== undefined) {
      lane.reserved.delete(holder);
      if (lane.pausedUntil <= at) return undefined;
    }
    const slot = Math.max(at, lane.next, lane.pausedUntil);
    lane.next = slot + this.slotMs;
    if (slot <= at) return undefined;
    lane.reserved.set(holder, slot);
    return new Date(slot);
  }

  takeNow(installation: string, now: Date): void {
    const at = now.getTime();
    const lane = this.laneOf(installation, at);
    lane.next = Math.max(at, lane.next) + this.slotMs;
  }

  pauseUntil(installation: string, until: Date): void {
    const lane = this.laneOf(installation, Number.NEGATIVE_INFINITY);
    lane.pausedUntil = Math.max(lane.pausedUntil, until.getTime());
  }

  private laneOf(installation: string, at: number): Lane {
    let lane = this.lanes.get(installation);
    if (lane === undefined) {
      lane = { next: 0, pausedUntil: 0, reserved: new Map<string, number>(), seen: Number.NEGATIVE_INFINITY };
      this.lanes.set(installation, lane);
      if (this.lanes.size > MAX_INSTALLATIONS) this.forgetPast(at);
    }
    if (!Number.isFinite(at)) return lane;
    // The clock went back: the slots and the pause were counted on the clock before; they are forgotten.
    if (at + CLOCK_STEP_MS < lane.seen) {
      lane.pausedUntil = 0;
      lane.next = 0;
      lane.reserved.clear();
    }
    lane.seen = Math.max(lane.seen, at);
    for (const [who, slot] of lane.reserved) if (slot + ABANDONED_AFTER_MS < at) lane.reserved.delete(who);
    // No slot lies further than the pause and the publications already waiting make it; one further away is a leftover of a clock that went back.
    const horizon = Math.max(at, lane.pausedUntil) + this.slotMs * (lane.reserved.size + 1);
    if (lane.next > horizon) {
      lane.next = 0;
      lane.reserved.clear();
    }
    return lane;
  }

  private forgetPast(at: number): void {
    for (const [key, lane] of this.lanes) if (lane.next <= at && lane.pausedUntil <= at && lane.reserved.size === 0) this.lanes.delete(key);
  }
}
