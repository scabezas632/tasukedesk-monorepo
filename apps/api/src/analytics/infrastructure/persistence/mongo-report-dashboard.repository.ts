import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ReportDashboard } from '../../domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../../domain/report-dashboard.repository.js';
import { toReportDashboard, toReportDashboardDocument } from './report-dashboard.mapper.js';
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
    if (dashboard.isDeleted) return this.remove(dashboard);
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

  /** The record goes, conditional on the version it was loaded with, and its event is written in the same transaction. */
  private async remove(dashboard: ReportDashboard): Promise<Result<void, ConcurrencyError>> {
    const events = dashboard.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.dashboards.deleteOne({ _id: toBinary(dashboard.id), version: dashboard.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(AGGREGATE_TYPE, dashboard.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) dashboard.acknowledgeEvents(events);
    return outcome;
  }
}
