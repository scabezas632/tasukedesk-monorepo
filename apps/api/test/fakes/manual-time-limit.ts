import { expect, vi } from 'vitest';
import { GaugeReadTimeoutError } from '../../src/shared/application/metrics.js';
import type { TimeLimit } from '../../src/shared/application/metrics.js';

/**
 * A time limit the test expires by hand instead of a timer (`withTimeLimit` in production). A spec whose healthy location reads a real database cannot
 * fake the global timers (the driver schedules its own), so it waits until only the hung reads are still running and then expires them.
 */
export class ManualTimeLimit {
  private readonly running = new Set<() => void>();

  readonly limit: TimeLimit = <T>(work: Promise<T>, limitMs: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const expire = (): void => {
        reject(new GaugeReadTimeoutError(limitMs));
      };
      this.running.add(expire);
      void work.then(resolve, reject).finally(() => this.running.delete(expire));
    });

  /** How many limited works have not settled yet. */
  get pending(): number {
    return this.running.size;
  }

  /** Waits (on real time) until exactly `stillRunning` works have not settled, then expires them, as their time limit would. */
  async expireWhenOnly(stillRunning: number): Promise<void> {
    await vi.waitFor(() => {
      expect(this.running.size).toBe(stillRunning);
    });
    for (const expire of [...this.running]) {
      this.running.delete(expire);
      expire();
    }
  }
}
