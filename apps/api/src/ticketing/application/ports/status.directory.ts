import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the ticketing context asks of the products context about statuses (ADR-0027, golden rule 5): the CATEGORY of a status,
 * which is what the rules about a ticket work on, never its name. A ticket stores the id of its status only; renaming or
 * archiving a status does not rewrite it. The products context implements it.
 */
export interface StatusDirectory {
  /** The category of the status of that product, archived or not (a ticket may still be in an archived status); `None` for one that is not the product's. */
  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>>;
  /** The status exists in the product and is ACTIVE: an archived or unknown one takes no new tickets, and a discarded ticket goes back only to one that does (ADR-0024). */
  isActive(productId: string, statusId: string): Promise<boolean>;
}
