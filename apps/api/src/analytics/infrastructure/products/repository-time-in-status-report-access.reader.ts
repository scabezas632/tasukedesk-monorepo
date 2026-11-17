import type { ProductRepository } from '../../../products/domain/product.repository.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TimeInStatusReportAccessReader } from '../../application/ports/time-in-status-report-access.reader.js';

export class RepositoryTimeInStatusReportAccessReader implements TimeInStatusReportAccessReader {
  constructor(private readonly products: ProductRepository) {}

  async timeInStatusMinimumRoleOf(productId: string): Promise<Option<ProductRole>> {
    return (await this.products.findById(productId)).map((product) => product.timeInStatusReport.minimumRole);
  }
}
