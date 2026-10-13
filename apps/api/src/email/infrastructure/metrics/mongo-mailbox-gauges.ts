import type { Model } from 'mongoose';
import { cachedRead, GAUGE_CACHE_MS, GAUGE_QUERY_MAX_MS } from '../../../shared/application/metrics.js';
import type { Metrics } from '../../../shared/application/metrics.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { MAILBOX_STATUSES } from '../../domain/support-mailbox.js';
import type { MailboxStatus } from '../../domain/support-mailbox.js';
import { SUPPORT_MAILBOXES } from '../../application/email-intake.metrics.js';
import type { SupportMailboxDoc } from '../persistence/support-mailbox.schema.js';

/**
 * The support mailboxes of every tenant location counted by status (SP-14), across tenants by design: one aggregation per location over a small collection,
 * the status only, never an address or a tenant.
 */
export class MongoMailboxGauges {
  /** `mailboxesAt`: the `support_mailboxes` of every tenant location (the registry's, in production). */
  constructor(private readonly mailboxesAt: () => Promise<ReadonlyArray<Model<SupportMailboxDoc>>>) {}

  async read(): Promise<ReadonlyMap<MailboxStatus, number>> {
    const counts = new Map<MailboxStatus, number>(MAILBOX_STATUSES.map((status) => [status, 0]));
    for (const mailboxes of await this.mailboxesAt()) {
      const rows = await mailboxes
        .aggregate<{ _id: unknown; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }])
        .option({ maxTimeMS: GAUGE_QUERY_MAX_MS })
        .exec();
      for (const row of rows) {
        const status = MAILBOX_STATUSES.find((known) => known === row._id);
        if (status !== undefined) counts.set(status, (counts.get(status) ?? 0) + row.count);
      }
    }
    return counts;
  }
}

/** The gauge, every status present (0 included, so "disconnected > 0" is an alert on a series that always exists), read at most once per `GAUGE_CACHE_MS`. */
export function registerMailboxGauges(metrics: Metrics, source: { read(): Promise<ReadonlyMap<MailboxStatus, number>> }, clock: Clock): void {
  const read = cachedRead(() => source.read(), { clock, ttlMs: GAUGE_CACHE_MS });
  metrics.gauge(SUPPORT_MAILBOXES, async () => [...(await read())].map(([status, value]) => ({ value, labels: { status } })));
}
