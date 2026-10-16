import { levelTargetsOf } from '../../../products/application/ports/product-sla.reader.js';
import type { ProductPolicySlaReader } from '../../../products/application/ports/product-sla.reader.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from '../../application/ports/level-sla-terms.directory.js';

/**
 * Implements the escalations port `LevelSlaTermsDirectory` (ADR-0058 §6) with the products port `ProductPolicySlaReader` (ADR-0060): the product's SLA as
 * configured now, with the level targets of the policy of the ticket's company (or the default one).
 */
export class ProductLevelSlaTermsDirectory implements LevelSlaTermsDirectory {
  constructor(private readonly products: ProductPolicySlaReader) {}

  async termsOf(productId: string, companyId: string | null): Promise<Option<LevelSlaTerms>> {
    return (await this.products.slaFor(productId, companyId)).map((sla) => ({
      policyId: sla.policyId,
      enabled: sla.enabled,
      enabledAt: sla.enabledAt,
      calendar: sla.calendar,
      calendarHistory: sla.calendarHistory,
      targetsFor: (level, priority) => levelTargetsOf(sla, level)?.[priority],
    }));
  }

  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    return this.products.policyNamesOf(productId);
  }
}
