import type { ReportDashboardSeeds } from '../../src/analytics/domain/initial-report-dashboard.js';
import { ReportDashboard } from '../../src/analytics/domain/report-dashboard.js';
import type { ReportDashboardSnapshot } from '../../src/analytics/domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../../src/analytics/domain/report-dashboard.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as `MongoReportDashboardRepository`: a write conditional on the version, with its events. */
export class InMemoryReportDashboardRepository implements ReportDashboardRepository {
  private readonly rows = new TenantRows<ReportDashboardSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<ReportDashboard>> {
    const row = this.rows.get(canonicalUuid(id) ?? id);
    return Promise.resolve(row === undefined ? None : Some(ReportDashboard.fromSnapshot(row)));
  }

  save(dashboard: ReportDashboard): Promise<Result<void, ConcurrencyError>> {
    const snapshot = dashboard.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('ReportDashboard', snapshot.id)));
    if (dashboard.isDeleted) this.rows.delete(snapshot.id);
    else this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...dashboard.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  countByProduct(productId: string): Promise<number> {
    return Promise.resolve(this.of(productId).length);
  }

  listByProduct(productId: string): Promise<readonly ReportDashboard[]> {
    return Promise.resolve(this.of(productId).map((row) => ReportDashboard.fromSnapshot(row)));
  }

  private of(productId: string): ReportDashboardSnapshot[] {
    const product = canonicalUuid(productId);
    return this.rows.values().filter((row) => row.productId === product).sort((a, b) => (a.id < b.id ? -1 : 1));
  }
}

/** Same contract as `MongoReportDashboardSeeds`: one mark per product, and a second one is refused. */
export class InMemoryReportDashboardSeeds implements ReportDashboardSeeds {
  private readonly rows = new TenantRows<{ readonly reportDashboardId: string; readonly seededAt: Date }>();

  isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    return Promise.resolve(product !== undefined && this.rows.get(product) !== undefined);
  }

  async markSeeded(productId: string, reportDashboardId: string, seededAt: Date): Promise<void> {
    if (await this.isSeeded(productId)) throw new Error(`Product ${productId} is already marked`);
    this.rows.set(canonicalUuid(productId) ?? productId, { reportDashboardId, seededAt });
  }
}
