import type { Option } from '../../../shared/kernel/result.js';
import type { TicketSlaTerms } from '../../domain/ticket-sla.js';

/** The customer's SLA of a product as the clocks of its tickets read it (ADR-0058), plus whether it is on: a ticket that enters a product with it off gets no clock. */
export interface ProductSlaTerms extends TicketSlaTerms {
  readonly enabled: boolean;
  /** ADR-0059 §1: the instant of the last activation (`null` while off or unknown): only tickets created since then get clocks. */
  readonly enabledAt: Date | null;
}

/**
 * What ticketing asks of the products context for the SLA clocks (ADR-0058): the SLA of a product as configured NOW (§8: a running clock uses the targets in
 * force when it is recalculated, and the calendar for the time that has not elapsed yet). `None` for a product that does not exist. Read on every change that
 * moves a clock, in the unit of work of that change.
 */
export interface SlaTermsDirectory {
  termsOf(productId: string): Promise<Option<ProductSlaTerms>>;
}
