import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ProductCustomerNotices } from '../../domain/automation-notice-rules.js';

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
  /** ADR-0091 §1, §5: the tag of that product's catalog and whether it is active (archived, never deleted); `None` for one that is not the product's. */
  tagOf(productId: string, tagId: string): Promise<Option<{ readonly active: boolean }>>;
  /** ADR-0116 §14: an alias of a group of the organization that points at that product, available or not (§10); another product's or an unknown one is not. */
  isAliasOf(productId: string, aliasId: string): Promise<boolean>;
  /**
   * ADR-0116 §14, in the caller's unit of work: whether every alias is still one of the product (as `isAliasOf`), and if so keeps them until it commits by writing
   * the groups that hold them, so a concurrent removal of one conflicts on its group and retries, then sees the rule it must pause (no write skew). `Err` when a
   * group changed meanwhile; nothing written when an alias is not the product's.
   */
  holdAliases(productId: string, aliasIds: readonly string[]): Promise<Result<boolean, ConcurrencyError>>;
}

/**
 * What the automations context reads of a product to give it its pre-created notice rules (ADR-0085 §9): its acknowledgement, its escalation notice and its
 * customer's language, as the products context keeps them. `None` for a product of no organization of the context. The products context implements it.
 */
export interface AutomationProductNotices {
  customerNoticesOf(productId: string): Promise<Option<ProductCustomerNotices>>;
}

/** The products of the organization of the context (ADR-0085 §9: the post-rollout step reconciles each one). The products context implements it. */
export interface AutomationProductList {
  /** Every product of the organization of the context, active or not. */
  productIds(): Promise<readonly string[]>;
}
