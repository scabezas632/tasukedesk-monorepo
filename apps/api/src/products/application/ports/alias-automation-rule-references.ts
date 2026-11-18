import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/**
 * ADR-0116 §14 with ADR-0115 §2: the cleanup of the automation rules that name an alias of a product group when it is removed (by hand, with its product leaving the
 * group, or with its group, topic or product): each rule loses its `ALIAS` conditions on it and is paused, as with a deleted topic. Rules are of a product and name
 * only aliases that point at it, so the cleanup is asked product by product. The automations context implements it (`AutomationRuleTopicReferences`, bound through
 * its `AutomationRuleStoreModule`); it joins the unit of work it is called in. Ids are canonical text.
 */
export interface AliasAutomationRuleReferences {
  /** Removes those aliases from every rule of the product that names one, pausing each, with their events. Nothing for an empty list. */
  forgetAliases(productId: string, aliasIds: readonly string[], ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
}
