import { OrganizationReportDashboard } from '../../src/analytics/domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardSnapshot } from '../../src/analytics/domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardRepository } from '../../src/analytics/domain/organization-report-dashboard.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as `MongoOrganizationReportDashboardRepository`: a write conditional on the version, with its events. */
export class InMemoryOrganizationReportDashboardRepository implements OrganizationReportDashboardRepository {
  private readonly rows = new TenantRows<OrganizationReportDashboardSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<OrganizationReportDashboard>> {
    const row = this.rows.get(canonicalUuid(id) ?? id);
    return Promise.resolve(row === undefined ? None : Some(OrganizationReportDashboard.fromSnapshot(row)));
  }

  save(dashboard: OrganizationReportDashboard): Promise<Result<void, ConcurrencyError>> {
    const snapshot = dashboard.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('OrganizationReportDashboard', snapshot.id)));
    if (dashboard.isDeleted) this.rows.delete(snapshot.id);
    else this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...dashboard.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.values().length);
  }

  list(): Promise<readonly OrganizationReportDashboard[]> {
    return Promise.resolve([...this.rows.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((row) => OrganizationReportDashboard.fromSnapshot(row)));
  }

  /** What deleting a product does to the lists (ADR-0115 §3), without its second step: a dashboard with no product left stays, as in the middle of it. */
  withdraw(productId: string): void {
    for (const row of [...this.rows.values()]) this.rows.set(row.id, { ...row, version: row.version + 1, productIds: row.productIds.filter((id) => id !== productId) });
  }
}
