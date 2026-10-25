import type { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';

/**
 * ADR-0085 §4: the ENABLED rules of a product that `runsOn` picks, in the order of the product's list, first to last. A rule the list does not hold yet is
 * not run.
 */
export async function enabledRulesOf(
  stores: { readonly rules: AutomationRuleRepository; readonly orders: AutomationRuleOrderRepository },
  productId: string,
  runsOn: (rule: AutomationRule) => boolean,
): Promise<AutomationRule[]> {
  const order = await stores.orders.findByProduct(productId);
  if (order.isNone()) return [];
  const byId = new Map((await stores.rules.listByProduct(productId)).map((rule) => [rule.id, rule]));
  return order
    .unwrap()
    .ruleIds.map((id) => byId.get(id))
    .filter((rule): rule is AutomationRule => rule !== undefined && rule.enabled && runsOn(rule));
}
