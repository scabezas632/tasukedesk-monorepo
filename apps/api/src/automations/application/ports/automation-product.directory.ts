import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/**
 * What the automations context asks of the products context to check the references of a rule (ADR-0085 §2, §3): the topics, statuses and teams of THE
 * product. An id of another product is not found, however valid. The products context implements it.
 */
export interface AutomationProductDirectory {
  /** The product exists in the organization of the context: a product id of another organization (or none) is not found (ADR-0030). */
  productExists(productId: string): Promise<boolean>;
  /** The topic of that product and whether it is active (ADR-0042: archived, never deleted); `None` for one that is not the product's. */
  topicOf(productId: string, topicId: string): Promise<Option<{ readonly active: boolean }>>;
  /** The category of a status of that product, archived or not (a ticket may still be in an archived status); `None` for one that is not the product's. */
  statusCategoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>>;
  isTeamOf(productId: string, teamId: string): Promise<boolean>;
}
