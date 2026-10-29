import type { ProductRepository } from '../../../products/domain/product.repository.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ProductReportAccessReader } from '../../application/ports/product-report-access.reader.js';

export class RepositoryProductReportAccessReader implements ProductReportAccessReader {
  constructor(private readonly products: ProductRepository) {}

  async reportMinimumRoleOf(productId: string): Promise<Option<ProductRole>> {
    return (await this.products.findById(productId)).map((product) => product.satisfactionSurvey.reportMinimumRole);
  }
}
