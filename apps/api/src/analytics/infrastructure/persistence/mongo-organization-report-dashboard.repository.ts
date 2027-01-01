import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { OrganizationReportDashboard } from '../../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardRepository } from '../../domain/organization-report-dashboard.repository.js';
import { toOrganizationReportDashboard, toOrganizationReportDashboardDocument } from './organization-report-dashboard.mapper.js';
import type { OrganizationReportDashboardDoc } from './organization-report-dashboard.schema.js';
import { removeAggregate } from './remove-aggregate.js';

const AGGREGATE_TYPE = 'OrganizationReportDashboard';

/** `organization_report_dashboards` (ADR-0192 §8) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoOrganizationReportDashboardRepository implements OrganizationReportDashboardRepository {
  constructor(
    private readonly dashboards: TenantScopedCollection<OrganizationReportDashboardDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<OrganizationReportDashboard>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.dashboards.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toOrganizationReportDashboard(doc));
  }

  save(dashboard: OrganizationReportDashboard): Promise<Result<void, ConcurrencyError>> {
    if (dashboard.isDeleted) return removeAggregate(this.writer, this.dashboards, dashboard, AGGREGATE_TYPE);
    return this.writer.saveAggregate(this.dashboards, dashboard, { aggregateType: AGGREGATE_TYPE, document: toOrganizationReportDashboardDocument(dashboard.toSnapshot()) });
  }

  count(): Promise<number> {
    return this.dashboards.countDocuments({});
  }

  async list(): Promise<readonly OrganizationReportDashboard[]> {
    return (await this.dashboards.find({}, { sort: { _id: 1 } })).map(toOrganizationReportDashboard);
  }
}
