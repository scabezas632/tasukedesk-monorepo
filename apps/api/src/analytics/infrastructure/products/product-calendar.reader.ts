import type { ProductSlaReader } from '../../../products/application/ports/product-sla.reader.js';
import type { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ProductCalendarReader } from '../../application/ports/product-calendar.reader.js';

/**
 * ADR-0114 decision 13: the calendar of a product as it is now, taken from its SLA readout through `PRODUCT_SLA_READER`. Every product has one, so it is returned
 * whatever `ProductSla.enabled` says, and `calendarHistory` is ignored on purpose (decision 4: the view uses the current calendar).
 */
export class ProductCalendarReaderOverSla implements ProductCalendarReader {
  constructor(private readonly sla: ProductSlaReader) {}

  async calendarOf(productId: string): Promise<Option<BusinessCalendar>> {
    return (await this.sla.slaOf(productId)).map((sla) => sla.calendar);
  }
}
