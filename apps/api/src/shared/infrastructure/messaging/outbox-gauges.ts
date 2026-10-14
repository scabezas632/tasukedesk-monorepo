import type { AppLogger } from '../../application/app-logger.js';
import type { Clock } from '../../kernel/clock.js';
import { EachLocationReader } from '../metrics/read-each-location.js';
import { OutboxStatus } from '../persistence/outbox.schema.js';
import { GAUGE_QUERY_OPTIONS } from '../metrics/gauge-query-options.js';
import type { TimeLimit } from '../../application/metrics.js';
import type { OutboxLocations } from './in-process-event-dispatcher.js';

export interface OutboxSnapshot {
  readonly at: Date;
  /** Events not delivered yet (`pending`), due or backing off. */
  readonly pending: number;
  /** When the oldest pending event that is due became due; `null` when none is. */
  readonly oldestDueAt: Date | null;
  /** Events the dispatcher gave up on (`failed`), kept for an operator. */
  readonly failed: number;
}

/**
 * The gauges of the outbox (SP-14), read from the outbox of every tenant location, across tenants by design like the dispatcher: counts and one date on the
 * `status, nextAttemptAt` index, never a document. The locations are read at once and on their own (`EachLocationReader`): one that fails or hangs is left
 * out and logged, and the others still give their reading.
 */
export class MongoOutboxGauges {
  private readonly reader: EachLocationReader<string>;

  constructor(
    private readonly locations: OutboxLocations,
    private readonly clock: Clock,
    logger: AppLogger,
    timeLimit?: TimeLimit,
  ) {
    this.reader = new EachLocationReader('outbox', logger, timeLimit);
  }

  async read(): Promise<OutboxSnapshot> {
    const at = this.clock.now();
    const readings = await this.reader.read(await this.locations.all(), (location) => this.readAt(location, at));
    let pending = 0;
    let failed = 0;
    let oldestDueAt: Date | null = null;
    for (const reading of readings) {
      pending += reading.pending;
      failed += reading.failed;
      if (reading.oldestDueAt !== null && (oldestDueAt === null || reading.oldestDueAt < oldestDueAt)) oldestDueAt = reading.oldestDueAt;
    }
    return { at, pending, oldestDueAt, failed };
  }

  /** One location: its three queries at once, each bounded by `GAUGE_QUERY_OPTIONS`. */
  private async readAt(location: string, at: Date): Promise<Omit<OutboxSnapshot, 'at'>> {
    const outbox = await this.locations.outboxAt(location);
    const [pending, failed, oldest] = await Promise.all([
      outbox.countDocuments({ status: OutboxStatus.PENDING }).setOptions(GAUGE_QUERY_OPTIONS).exec(),
      outbox.countDocuments({ status: OutboxStatus.FAILED }).setOptions(GAUGE_QUERY_OPTIONS).exec(),
      outbox
        .findOne({ status: OutboxStatus.PENDING, nextAttemptAt: { $lte: at } }, { nextAttemptAt: 1, _id: 0 })
        .sort({ nextAttemptAt: 1 })
        .setOptions(GAUGE_QUERY_OPTIONS)
        .lean<{ nextAttemptAt: Date }>()
        .exec(),
    ]);
    return { pending, failed, oldestDueAt: oldest === null ? null : oldest.nextAttemptAt };
  }
}
