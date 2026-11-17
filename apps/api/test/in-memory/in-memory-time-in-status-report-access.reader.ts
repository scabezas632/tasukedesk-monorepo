import type { TimeInStatusReportAccessReader } from '../../src/analytics/application/ports/time-in-status-report-access.reader.js';
import type { ProductRole } from '../../src/shared/kernel/actor-ref.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { InMemoryProductRepository } from './in-memory-product.repository.js';

/** The analytics view of the products in an in-memory repository: the minimum role of each one's time in status report. */
export class InMemoryTimeInStatusReportAccessReader implements TimeInStatusReportAccessReader {
  constructor(private readonly products: InMemoryProductRepository) {}

  async timeInStatusMinimumRoleOf(productId: string): Promise<Option<ProductRole>> {
    return (await this.products.findById(productId)).map((product) => product.timeInStatusReport.minimumRole);
  }
}
