import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** What the CSAT report reads of a product (ADR-0089 §3): the minimum role it chose for the report, without importing the products domain. */
export interface ProductReportAccessReader {
  /** `None` when the product does not exist. */
  reportMinimumRoleOf(productId: string): Promise<Option<ProductRole>>;
}
