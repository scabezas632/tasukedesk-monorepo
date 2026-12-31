import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ReportDashboardSeeds } from '../../domain/initial-report-dashboard.js';
import type { ReportDashboardSeedDoc } from './report-dashboard-seed.schema.js';

/** `report_dashboard_seeds` behind the tenant chokepoint: one mark per product, its id the product's, inside the unit of work that seeds it. */
export class MongoReportDashboardSeeds implements ReportDashboardSeeds {
  constructor(private readonly seeds: TenantScopedCollection<ReportDashboardSeedDoc>) {}

  async isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    if (product === undefined) return false;
    return (await this.seeds.findOne({ _id: toBinary(product) })) !== null;
  }

  async markSeeded(productId: string, reportDashboardId: string, at: Date): Promise<void> {
    await this.seeds.create([{ _id: toBinary(productId), reportDashboardId: toBinary(reportDashboardId), seededAt: at }]);
  }
}
