import type { Option } from '../../../shared/kernel/result.js';
import type { TicketSlaTerms } from '../../domain/ticket-sla.js';

/**
 * The customer's SLA of a product as the clocks of its tickets read it (ADR-0058), plus whether it is on: a ticket that enters a product with it off gets no clock.
 * Since ADR-0060 its targets are those of one policy of the product, whose id the clocks keep.
 */
export interface ProductSlaTerms extends TicketSlaTerms {
  readonly policyId: string;
  readonly enabled: boolean;
  /** ADR-0059 §1: the instant of the last activation (`null` while off or unknown): only tickets created since then get clocks. */
  readonly enabledAt: Date | null;
}

/**
 * What ticketing asks of the products context for the SLA clocks (ADR-0058): the SLA of a product as configured NOW (§8: a running clock uses the targets in
 * force when it is recalculated, and the calendar for the time that has not elapsed yet), with the targets of the policy `companyId` has in the product, or of
 * its default policy when the company has none or is `null` (ADR-0060 §3; the calendar, the ON_HOLD pause and the switch are the product's, the same for every
 * policy). `None` for a product that does not exist. Read on every change that moves a clock, in the unit of work of that change.
 */
export interface SlaTermsDirectory {
  termsOf(productId: string, companyId: string | null): Promise<Option<ProductSlaTerms>>;
  /** ADR-0060 §8.6, §8.8: the names of the live policies of the product, by id; a kept id that is not in it is a policy deleted since. */
  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>>;
}
