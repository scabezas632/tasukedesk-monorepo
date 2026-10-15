import { levelTargetsOf } from '../../../products/application/ports/product-sla.reader.js';
import type { ProductSlaReader } from '../../../products/application/ports/product-sla.reader.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from '../../application/ports/level-sla-terms.directory.js';

/** Implements the escalations port `LevelSlaTermsDirectory` (ADR-0058 §6) with the products port `ProductSlaReader`: the product's SLA as configured now. */
export class ProductLevelSlaTermsDirectory implements LevelSlaTermsDirectory {
  constructor(private readonly products: ProductSlaReader) {}

  async termsOf(productId: string): Promise<Option<LevelSlaTerms>> {
    return (await this.products.slaOf(productId)).map((sla) => ({
      enabled: sla.enabled,
      enabledAt: sla.enabledAt,
      calendar: sla.calendar,
      calendarHistory: sla.calendarHistory,
      targetsFor: (level, priority) => levelTargetsOf(sla, level)?.[priority],
    }));
  }
}
