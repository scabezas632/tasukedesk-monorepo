import type { Clock } from '../../kernel/clock.js';
import { OutboxStatus } from '../persistence/outbox.schema.js';
import { GAUGE_QUERY_MAX_MS } from '../../application/metrics.js';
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
 * `status, nextAttemptAt` index, never a document.
 */
export class MongoOutboxGauges {
  constructor(
    private readonly locations: OutboxLocations,
    private readonly clock: Clock,
  ) {}

  async read(): Promise<OutboxSnapshot> {
    const at = this.clock.now();
    let pending = 0;
    let failed = 0;
    let oldestDueAt: Date | null = null;
    for (const location of await this.locations.all()) {
      const outbox = await this.locations.outboxAt(location);
      pending += await outbox.countDocuments({ status: OutboxStatus.PENDING }).maxTimeMS(GAUGE_QUERY_MAX_MS).exec();
      failed += await outbox.countDocuments({ status: OutboxStatus.FAILED }).maxTimeMS(GAUGE_QUERY_MAX_MS).exec();
      const oldest = await outbox
        .findOne({ status: OutboxStatus.PENDING, nextAttemptAt: { $lte: at } }, { nextAttemptAt: 1, _id: 0 })
        .sort({ nextAttemptAt: 1 })
        .maxTimeMS(GAUGE_QUERY_MAX_MS)
        .lean<{ nextAttemptAt: Date }>()
        .exec();
      if (oldest !== null && (oldestDueAt === null || oldest.nextAttemptAt < oldestDueAt)) oldestDueAt = oldest.nextAttemptAt;
    }
    return { at, pending, oldestDueAt, failed };
  }
}
