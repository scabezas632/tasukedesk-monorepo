import type { Model } from 'mongoose';
import { cachedRead, GAUGE_CACHE_MS } from '../../../shared/application/metrics.js';
import { GAUGE_QUERY_OPTIONS } from '../../../shared/infrastructure/metrics/gauge-query-options.js';
import type { Metrics, TimeLimit } from '../../../shared/application/metrics.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { EachLocationReader } from '../../../shared/infrastructure/metrics/read-each-location.js';
import { MAILBOX_STATUSES } from '../../domain/support-mailbox.js';
import type { MailboxStatus } from '../../domain/support-mailbox.js';
import { SUPPORT_MAILBOXES } from '../../application/email-intake.metrics.js';
import type { SupportMailboxDoc } from '../persistence/support-mailbox.schema.js';

/**
 * The support mailboxes of every tenant location counted by status (SP-14), across tenants by design: one aggregation per location over a small collection,
 * the status only, never an address or a tenant. The locations are read at once and on their own (`EachLocationReader`): one that fails or hangs is left out
 * and logged, and the others still give their counts.
 */
export class MongoMailboxGauges<L = string> {
  private readonly reader: EachLocationReader<L>;

  /** `locations`: every tenant location; `mailboxesAt`: the `support_mailboxes` of one (the registry's, in production). */
  constructor(
    private readonly locations: () => Promise<readonly L[]>,
    private readonly mailboxesAt: (location: L) => Promise<Model<SupportMailboxDoc>>,
    logger: AppLogger,
    timeLimit?: TimeLimit,
  ) {
    this.reader = new EachLocationReader('mailboxes', logger, timeLimit);
  }

  async read(): Promise<ReadonlyMap<MailboxStatus, number>> {
    const counts = new Map<MailboxStatus, number>(MAILBOX_STATUSES.map((status) => [status, 0]));
    const readings = await this.reader.read(await this.locations(), (location) => this.readAt(location));
    for (const rows of readings) {
      for (const row of rows) {
        const status = MAILBOX_STATUSES.find((known) => known === row._id);
        if (status !== undefined) counts.set(status, (counts.get(status) ?? 0) + row.count);
      }
    }
    return counts;
  }

  private async readAt(location: L): Promise<ReadonlyArray<{ _id: unknown; count: number }>> {
    const mailboxes = await this.mailboxesAt(location);
    return mailboxes
      .aggregate<{ _id: unknown; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }])
      .option(GAUGE_QUERY_OPTIONS)
      .exec();
  }
}

/** The gauge, every status present (0 included, so "disconnected > 0" is an alert on a series that always exists), read at most once per `GAUGE_CACHE_MS`. */
export function registerMailboxGauges(metrics: Metrics, source: { read(): Promise<ReadonlyMap<MailboxStatus, number>> }, clock: Clock): void {
  const read = cachedRead(() => source.read(), { clock, ttlMs: GAUGE_CACHE_MS });
  metrics.gauge(SUPPORT_MAILBOXES, async () => [...(await read())].map(([status, value]) => ({ value, labels: { status } })));
}
