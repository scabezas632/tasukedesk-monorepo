import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ReportDashboard } from '../../domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../../domain/report-dashboard.repository.js';
import { toReportDashboard, toReportDashboardDocument } from './report-dashboard.mapper.js';
import { removeAggregate } from './remove-aggregate.js';
import type { ReportDashboardDoc } from './report-dashboard.schema.js';

const AGGREGATE_TYPE = 'ReportDashboard';

/** `report_dashboards` (ADR-0192) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoReportDashboardRepository implements ReportDashboardRepository {
  constructor(
    private readonly dashboards: TenantScopedCollection<ReportDashboardDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<ReportDashboard>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.dashboards.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toReportDashboard(doc));
  }

  save(dashboard: ReportDashboard): Promise<Result<void, ConcurrencyError>> {
    if (dashboard.isDeleted) return removeAggregate(this.writer, this.dashboards, dashboard, AGGREGATE_TYPE);
    return this.writer.saveAggregate(this.dashboards, dashboard, { aggregateType: AGGREGATE_TYPE, document: toReportDashboardDocument(dashboard.toSnapshot()) });
  }

  async countByProduct(productId: string): Promise<number> {
    const product = canonicalUuid(productId);
    return product === undefined ? 0 : this.dashboards.countDocuments({ productId: toBinary(product) });
  }

  async listByProduct(productId: string): Promise<readonly ReportDashboard[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    return (await this.dashboards.find({ productId: toBinary(product) }, { sort: { _id: 1 } })).map(toReportDashboard);
  }
}
