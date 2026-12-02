import type { ProductPolicySlaReader } from '../../products/application/ports/product-sla.reader.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ProductSlaTerms, SlaTermsDirectory } from '../application/ports/sla-terms.directory.js';

/**
 * Implements the ticketing port `SlaTermsDirectory` (ADR-0058) with the products port `ProductPolicySlaReader` (ADR-0060): the product's SLA as configured now, with
 * the targets of the policy of the ticket's company (or the default one), in the clocks' terms.
 */
export class ProductSlaTermsDirectory implements SlaTermsDirectory {
  constructor(private readonly products: ProductPolicySlaReader) {}

  async termsOf(productId: string, companyId: string | null): Promise<Option<ProductSlaTerms>> {
    return (await this.products.slaFor(productId, companyId)).map((sla) => ({
      policyId: sla.policyId,
      enabled: sla.enabled,
      enabledAt: sla.enabledAt,
      calendarHistory: sla.calendarHistory,
      pauseOnHold: sla.pauseOnHold,
      measureFirstResponse: sla.measureFirstResponse,
      calendar: sla.calendar,
      targets: sla.customerTargets,
    }));
  }

  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    return this.products.policyNamesOf(productId);
  }
}
