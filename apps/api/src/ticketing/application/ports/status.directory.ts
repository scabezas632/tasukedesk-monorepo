import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * What the ticketing context asks of the products context about statuses (ADR-0027, golden rule 5): the CATEGORY of a status,
 * which is what the rules about a ticket work on, never its name. A ticket stores the id of its status only; renaming or
 * archiving a status does not rewrite it. The products context implements it.
 */
export interface StatusDirectory {
  /**
   * The status a customer message puts a SOLVED ticket back in (ADR-0035): the one that holds the product's REOPEN role, found by role and never by name,
   * with its category (OPEN) so the ticket keeps the category it will be in. `None` for a product without statuses, an unknown one or an id that is not one.
   */
  reopenStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>>;
  /**
   * The status a delivered reply puts a ticket in to wait for its customer (P18): the earliest active status of category WAITING_CUSTOMER of the product
   * (there is no default per category but NEW), with its category. `None` for a product without statuses, an unknown one or an id that is not one.
   */
  waitingCustomerStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>>;
  /**
   * ADR-0055 §5: the status the first open escalation of a ticket puts it in (the holder of the INTERNAL_REVIEW role) and the one it leaves to when the window
   * closes with something resolved (PENDING_COMMUNICATION), found by role and never by name, with their categories. When nothing was resolved it goes to the
   * REOPEN one (`reopenStatusOf`). `None` for a product without statuses, an unknown one or an id that is not one.
   */
  internalReviewStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>>;
  pendingCommunicationStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>>;
  /**
   * ADR-0125 §4: the status a ticket is in while an escalation or internal request of its window waits for the help desk (the holder of the
   * INFORMATION_REQUESTED role, category OPEN), found by role and never by name, with its category. `None` for a product without statuses, an unknown one
   * or an id that is not one.
   */
  informationRequestedStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>>;
  /** The category of the status of that product, archived or not (a ticket may still be in an archived status); `None` for one that is not the product's. */
  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>>;
  /**
   * The statuses of the product that only the escalations move a ticket into (ADR-0053 §7): the holders of the `INTERNAL_REVIEW` and `PENDING_COMMUNICATION`
   * sync roles, found by role and never by name, archived or not. The customer views read a ticket in one of them as `OPEN`. Empty for an unknown product.
   */
  escalationStatusIdsOf(productId: string): Promise<readonly string[]>;
  /**
   * ADR-0064 §5: every status of the product, ARCHIVED ones included (a ticket may still sit in one, and the board shows that column while it holds tickets), in the
   * catalog's order. Empty for a product without statuses, an unknown one or an id that is not one.
   */
  statusIdsOf(productId: string): Promise<readonly string[]>;
  /** The status exists in the product and is ACTIVE: an archived or unknown one takes no new tickets, and a discarded ticket goes back only to one that does (ADR-0024). */
  isActive(productId: string, statusId: string): Promise<boolean>;
}
