import type { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * The business calendar of a product as configured now (ADR-0058, ADR-0114 decision 13). Every product has one, so it is answered whether or not the product's SLA
 * is on. `None` only for a product that does not exist (or an id that is not one).
 */
export interface ProductCalendarReader {
  calendarOf(productId: string): Promise<Option<BusinessCalendar>>;
}
