import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductSla, ProductSlaReader } from '../application/ports/product-sla.reader.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { calendarOf } from '../domain/product-sla.js';
import type { ProductSlaSettings } from '../domain/product-sla.js';

/** Implements `ProductSlaReader` (ADR-0058) from the product aggregate: its SLA settings with the business calendar rebuilt from what is stored. */
export class ProductsSlaReader implements ProductSlaReader {
  constructor(private readonly products: ProductRepository) {}

  async slaOf(productId: string): Promise<Option<ProductSla>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.products.findById(id)).map((product) => {
      const sla = product.sla;
      const { enabledAt, calendarHistory } = product.slaTimeline;
      return {
        productId: id,
        enabled: sla.enabled,
        enabledAt: sla.enabled ? enabledAt : null,
        pauseOnHold: sla.pauseOnHold,
        calendar: calendarOf(sla),
        calendarHistory: calendarHistory.map((period) => ({ calendar: calendarOf({ ...sla, calendar: period.calendar } satisfies ProductSlaSettings), until: period.until })),
        customerTargets: sla.customerTargets,
        defaultLevelTargets: sla.defaultLevelTargets,
        levelTargets: sla.levelTargets,
      };
    });
  }
}
