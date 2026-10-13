import type { AppLogger } from '../../application/app-logger.js';
import { GAUGE_LOCATION_MAX_MS, GaugeReadTimeoutError, withTimeLimit } from '../../application/metrics.js';
import type { TimeLimit } from '../../application/metrics.js';
import { classifyError } from '../safe-error-code.js';

/**
 * Reads every tenant location at once for a gauge (SP-14), each within `GAUGE_LOCATION_MAX_MS`: one location whose database refuses or never answers is left
 * out, logged with the gauge and the error's classification (never its text nor the location), and the healthy ones still give a partial reading. When
 * there are locations and none could be read, it fails with the first fault, so the gauge is dropped from the scrape: zeros would read as "nothing waits".
 *
 * A location's read abandoned at its limit is not cancelled, so the location is not read again until it settles: a scrape in between leaves it out as
 * timed out, instead of piling another read up on a connection that does not answer. One reader per gauge keeps that state.
 */
export class EachLocationReader<L> {
  private readonly running = new Set<L>();

  /** `timeLimit`: `withTimeLimit` in production; a spec may expire the limit by hand. */
  constructor(
    private readonly gauge: string,
    private readonly logger: AppLogger,
    private readonly timeLimit: TimeLimit = withTimeLimit,
  ) {}

  async read<T>(locations: readonly L[], read: (location: L) => Promise<T>): Promise<T[]> {
    const settled = await Promise.allSettled(locations.map((location) => this.readOne(location, read)));
    const readings: T[] = [];
    const faults: unknown[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        readings.push(outcome.value);
        continue;
      }
      faults.push(outcome.reason);
      const { name, code } = classifyError(outcome.reason);
      this.logger.warn('metrics_gauge_location_failed', { gauge: this.gauge, error: name, ...(code !== undefined && { errorCode: code }) });
    }
    if (readings.length === 0 && faults.length > 0) throw faults[0];
    return readings;
  }

  private readOne<T>(location: L, read: (location: L) => Promise<T>): Promise<T> {
    if (this.running.has(location)) return Promise.reject(new GaugeReadTimeoutError(GAUGE_LOCATION_MAX_MS));
    this.running.add(location);
    const work = Promise.resolve().then(() => read(location));
    const done = (): void => {
      this.running.delete(location);
    };
    void work.then(done, done);
    return this.timeLimit(work, GAUGE_LOCATION_MAX_MS);
  }
}
