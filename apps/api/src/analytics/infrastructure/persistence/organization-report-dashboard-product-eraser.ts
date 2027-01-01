import type { ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { OrganizationReportDashboardDoc } from './organization-report-dashboard.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the report dashboards of several products (ADR-0192 §8): the deleted product leaves every list,
 * at a new version, and a dashboard left with no product goes. Not counted: they are of the organization, and what is left of each one stays.
 */
export class OrganizationReportDashboardProductEraser implements ProductDataEraser {
  readonly name = 'analytics.organization-report-dashboards';

  constructor(private readonly dashboards: TenantScopedCollection<OrganizationReportDashboardDoc>) {}

  count(): Promise<Record<string, never>> {
    return Promise.resolve({});
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    await this.dashboards.updateMany({ productIds: productId }, { $pull: { productIds: productId }, $inc: { version: 1 } });
    await this.dashboards.deleteMany({ productIds: { $size: 0 } });
    return undefined;
  }
}
