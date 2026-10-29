import type { ProductReportAccessReader } from '../../src/analytics/application/ports/product-report-access.reader.js';
import type { ProductRole } from '../../src/shared/kernel/actor-ref.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { InMemoryProductRepository } from './in-memory-product.repository.js';

/** The analytics view of the products in an in-memory repository: the minimum role of each one's CSAT report. */
export class InMemoryProductReportAccessReader implements ProductReportAccessReader {
  constructor(private readonly products: InMemoryProductRepository) {}

  async reportMinimumRoleOf(productId: string): Promise<Option<ProductRole>> {
    return (await this.products.findById(productId)).map((product) => product.satisfactionSurvey.reportMinimumRole);
  }
}
