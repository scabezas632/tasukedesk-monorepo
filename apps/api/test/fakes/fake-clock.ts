import type { Clock } from '../../src/shared/kernel/clock.js';

export interface Duration {
  readonly minutes?: number;
  readonly seconds?: number;
  readonly milliseconds?: number;
}

/**
 * The start of a fake clock whose dates reach a TTL index (sessions, used provider tokens, inbox rows), placed years ahead of the real clock on purpose.
 * MongoDB's TTL monitor runs on the real clock, not on the fake one: a fake date in the past would let it purge a document in the middle of a test.
 * Test time must stay ahead of real time, so move this date forward long before the real clock reaches it.
 */
export const TTL_SAFE_EPOCH = new Date('2036-06-01T12:00:00.000Z');

/** Deterministic clock: it only moves when a test advances it. */
export class FakeClock implements Clock {
  private current: number;

  constructor(start: Date = new Date('2026-01-01T00:00:00.000Z')) {
    this.current = start.getTime();
  }

  now(): Date {
    return new Date(this.current);
  }

  advance({ minutes = 0, seconds = 0, milliseconds = 0 }: Duration): void {
    this.current += minutes * 60_000 + seconds * 1000 + milliseconds;
  }
}
