import type { Model } from 'mongoose';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { cachedRead, gauge, GAUGE_CACHE_MS } from '../../../shared/application/metrics.js';
import type { Metrics, TimeLimit } from '../../../shared/application/metrics.js';
import { GAUGE_QUERY_OPTIONS } from '../../../shared/infrastructure/metrics/gauge-query-options.js';
import { EachLocationReader } from '../../../shared/infrastructure/metrics/read-each-location.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { ScanStatus } from '../../domain/attachment.js';
import type { AttachmentDoc } from '../persistence/attachment.schema.js';
import { HELD_STATES } from '../persistence/mongo-attachment.repository.js';

export const HELD_ATTACHMENTS = gauge('tasuke_attachments_held', 'Attachments of messages the antivirus has not answered about yet: nobody can download them.', {});

/** Every held file, of any organization. `tenantId` is there only so that the partial index of the held files, which starts with it, serves the query. */
export const HELD_BY_SCAN = { tenantId: { $ne: null }, scanStatus: ScanStatus.PENDING, state: { $in: HELD_STATES } };

/**
 * How many files the antivirus holds (ADR-0193 §7), across tenants by design: one count per tenant location, never an id, a name or a tenant. A location that
 * fails or hangs is left out and logged (`EachLocationReader`).
 */
export class MongoHeldAttachments<L = string> {
  private readonly reader: EachLocationReader<L>;

  /** `locations`: every tenant location; `attachmentsAt`: the attachments of one (the registry's, in production). */
  constructor(
    private readonly locations: () => Promise<readonly L[]>,
    private readonly attachmentsAt: (location: L) => Promise<Model<AttachmentDoc>>,
    logger: AppLogger,
    timeLimit?: TimeLimit,
  ) {
    this.reader = new EachLocationReader('held_attachments', logger, timeLimit);
  }

  async read(): Promise<number> {
    const counts = await this.reader.read(await this.locations(), (location) => this.countAt(location));
    return counts.reduce((total, count) => total + count, 0);
  }

  private async countAt(location: L): Promise<number> {
    const attachments = await this.attachmentsAt(location);
    const [row] = await attachments
      .aggregate<{ count: number }>([{ $match: HELD_BY_SCAN }, { $count: 'count' }])
      .option(GAUGE_QUERY_OPTIONS)
      .exec();
    return row?.count ?? 0;
  }
}

/** The gauge, read at most once per `GAUGE_CACHE_MS`. 0 in an installation without an antivirus. */
export function registerHeldAttachmentsGauge(metrics: Metrics, source: { read(): Promise<number> }, clock: Clock): void {
  const read = cachedRead(() => source.read(), { clock, ttlMs: GAUGE_CACHE_MS });
  metrics.gauge(HELD_ATTACHMENTS, async () => [{ value: await read(), labels: {} }]);
}
