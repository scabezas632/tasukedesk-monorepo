import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the contacts context asks of the products context (ADR-0025, ADR-0057): which team is the help desk of a product, the only team whose members read a contact's address.
 * Implemented over the products' teams; contacts never imports their domain. `None` for a product without a help desk and for a value that is not an id.
 */
export interface HelpDeskDirectory {
  helpDeskTeamOf(productId: string): Promise<Option<string>>;
}
