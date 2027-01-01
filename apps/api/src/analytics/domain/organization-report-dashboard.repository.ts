import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { OrganizationReportDashboard } from './organization-report-dashboard.js';

/** The report dashboards of several products of the tenant of the work in progress (ADR-0192 §8). An id that is not one finds nothing. */
export interface OrganizationReportDashboardRepository {
  findById(id: string): Promise<Option<OrganizationReportDashboard>>;
  /** Written with its events, conditional on the version it was loaded with; a deleted one is removed. */
  save(dashboard: OrganizationReportDashboard): Promise<Result<void, ConcurrencyError>>;
  count(): Promise<number>;
  /** All of them, in the order they were created. */
  list(): Promise<readonly OrganizationReportDashboard[]>;
}
