import type { Clock } from '../../src/shared/kernel/clock.js';

export interface Duration {
  readonly minutes?: number;
  readonly seconds?: number;
  readonly milliseconds?: number;
}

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
