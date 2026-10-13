import { Logger } from '@nestjs/common';
import { gauge, GAUGE_READ_MAX_MS, NOOP_METRICS, withTimeLimit } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';
import { describeError } from '../safe-error-code.js';
import type { MigrationsConfig } from './migrations.config.js';

export const MIGRATIONS_PENDING = gauge(
  'tasuke_migrations_pending',
  'Data migrations of this build not applied yet, counted when this process booted (all locations).',
  {},
);

/**
 * The migrations step of the boot, which the connection lifecycle runs once the connection is open (MongoModule wires it): the runner when
 * `MIGRATIONS_AUTO_RUN` is on, nothing otherwise (the operator runs `migrate` as its own step, docs/14). Then it counts what is still pending for the
 * gauge of the operational metrics (SP-14); a count that fails leaves the gauge without a series and never fails the boot. The count reads every location
 * and only feeds a gauge, so it gets the time limit of a gauge read (`GAUGE_READ_MAX_MS`): a location that never answers delays the boot at most that
 * long, and the count is then abandoned like a failed one.
 */
export class BootMigrations {
  private pending: number | undefined;

  constructor(
    private readonly runner: { run(): Promise<unknown>; pendingCount(): Promise<number> },
    private readonly settings: Pick<MigrationsConfig, 'autoRun'>,
    metrics: Metrics = NOOP_METRICS,
  ) {
    metrics.gauge(MIGRATIONS_PENDING, () => Promise.resolve(this.pending === undefined ? [] : [{ value: this.pending, labels: {} }]));
  }

  async run(): Promise<void> {
    if (this.settings.autoRun) await this.runner.run();
    try {
      this.pending = await withTimeLimit(this.runner.pendingCount(), GAUGE_READ_MAX_MS);
    } catch (error) {
      this.pending = undefined;
      new Logger(BootMigrations.name).warn(`migrations_pending_count_failed ${describeError(error)}`);
    }
  }
}
