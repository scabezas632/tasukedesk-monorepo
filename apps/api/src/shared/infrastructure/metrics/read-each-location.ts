import type { AppLogger } from '../../application/app-logger.js';
import { GAUGE_LOCATION_MAX_MS, withTimeLimit } from '../../application/metrics.js';
import { classifyError } from '../safe-error-code.js';

/**
 * Reads every tenant location at once for a gauge (SP-14), each within `GAUGE_LOCATION_MAX_MS`: one location whose database refuses or never answers is left
 * out, logged with the gauge and the error's classification (never its text nor the location), and the healthy ones still give a partial reading. When
 * there are locations and none could be read, it fails with the first fault, so the gauge is dropped from the scrape: zeros would read as "nothing waits".
 */
export async function readEachLocation<L, T>(gauge: string, locations: readonly L[], read: (location: L) => Promise<T>, logger: AppLogger): Promise<T[]> {
  const settled = await Promise.allSettled(locations.map((location) => withTimeLimit(Promise.resolve().then(() => read(location)), GAUGE_LOCATION_MAX_MS)));
  const readings: T[] = [];
  const faults: unknown[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      readings.push(outcome.value);
      continue;
    }
    faults.push(outcome.reason);
    const { name, code } = classifyError(outcome.reason);
    logger.warn('metrics_gauge_location_failed', { gauge, error: name, ...(code !== undefined && { errorCode: code }) });
  }
  if (readings.length === 0 && faults.length > 0) throw faults[0];
  return readings;
}
