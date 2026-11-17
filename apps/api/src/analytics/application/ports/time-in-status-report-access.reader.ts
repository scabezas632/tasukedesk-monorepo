import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the time in status report reads of a product (ADR-0114 decision 12): the minimum role it chose for that report, a setting of its own and independent of
 * the CSAT `reportMinimumRole`. Without importing the products domain.
 */
export interface TimeInStatusReportAccessReader {
  /** `None` when the product does not exist. */
  timeInStatusMinimumRoleOf(productId: string): Promise<Option<ProductRole>>;
}
