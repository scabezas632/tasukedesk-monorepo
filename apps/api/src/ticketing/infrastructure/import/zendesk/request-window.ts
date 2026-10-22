import type { Clock } from '../../../../shared/kernel/clock.js';

const MINUTE_MS = 60_000;

/**
 * A client-side budget of requests per rolling minute: `take()` returns at once while the last minute holds fewer requests than the limit, and otherwise
 * sleeps until the oldest one leaves the window. Time comes from the injected clock and sleeper, so a test never waits.
 */
export class RequestWindow {
  private readonly sent: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly clock: Clock,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  async take(): Promise<void> {
    for (;;) {
      const now = this.clock.now().getTime();
      while (this.sent.length > 0 && (this.sent[0] ?? 0) <= now - MINUTE_MS) this.sent.shift();
      if (this.sent.length < this.limit) {
        this.sent.push(now);
        return;
      }
      await this.sleep((this.sent[0] ?? now) + MINUTE_MS - now);
    }
  }
}
