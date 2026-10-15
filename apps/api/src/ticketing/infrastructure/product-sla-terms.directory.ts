import type { ProductSlaReader } from '../../products/application/ports/product-sla.reader.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ProductSlaTerms, SlaTermsDirectory } from '../application/ports/sla-terms.directory.js';

/** Implements the ticketing port `SlaTermsDirectory` (ADR-0058) with the products port `ProductSlaReader`: the product's SLA as configured now, in the clocks' terms. */
export class ProductSlaTermsDirectory implements SlaTermsDirectory {
  constructor(private readonly products: ProductSlaReader) {}

  async termsOf(productId: string): Promise<Option<ProductSlaTerms>> {
    return (await this.products.slaOf(productId)).map((sla) => ({ enabled: sla.enabled, enabledAt: sla.enabledAt, calendarHistory: sla.calendarHistory, pauseOnHold: sla.pauseOnHold, calendar: sla.calendar, targets: sla.customerTargets }));
  }
}
