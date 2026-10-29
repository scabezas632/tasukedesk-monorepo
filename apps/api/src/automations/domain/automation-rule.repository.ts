import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { AutomationRuleOrder } from './automation-rule-order.js';
import type { AutomationRule } from './automation-rule.js';

/** What a deleted rule leaves behind (ADR-0085 §5): its id and the name it had, so the history still names it. */
export interface DeletedAutomationRuleLabel {
  readonly id: string;
  readonly name: string;
}

/** The `automation_rules` collection (ADR-0085), in the organization of the context. */
export interface AutomationRuleRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<AutomationRule>>;
  /** Every rule of the product, enabled or not, in no particular order (the order is the `AutomationRuleOrder`'s). Empty for a product that is not an id. */
  listByProduct(productId: string): Promise<AutomationRule[]>;
  /**
   * Writes the rule with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. A
   * deleted rule (`isDeleted`) is removed instead, with its event.
   */
  save(rule: AutomationRule): Promise<Result<void, ConcurrencyError>>;
  /**
   * The rules of the product deleted since tombstones exist (ADR-0085 §5), as id and name: a delete writes its tombstone in the same transaction. Rules deleted
   * before have none. Oldest delete first, then by id. Empty for a product that is not an id. The live rules never come from here.
   */
  listDeletedLabels(productId: string): Promise<DeletedAutomationRuleLabel[]>;
}

/** The `automation_rule_orders` collection: one ordered list per product (ADR-0085 §4, §7). */
export interface AutomationRuleOrderRepository {
  /** `None` for a product that has never had a rule (start from `AutomationRuleOrder.empty`), and for a value that is not an id. */
  findByProduct(productId: string): Promise<Option<AutomationRuleOrder>>;
  /** Writes the list with its events, conditional on the version it was loaded with (0: it is new); a stale write is `Err(ConcurrencyError)`. */
  save(order: AutomationRuleOrder): Promise<Result<void, ConcurrencyError>>;
}

/**
 * ADR-0085 §9, rolling update: the migrated notice rules that were on are stored so that the previous release never runs them (its old handlers still send
 * those notices) while this one does. Once no process of the previous release can run, the post-rollout step makes them plain enabled rules.
 */
export interface PendingAutomationRules {
  /** Every rule of the organization of the context pending activation becomes a plain enabled rule. Idempotent; the number activated. */
  activatePending(): Promise<number>;
}
