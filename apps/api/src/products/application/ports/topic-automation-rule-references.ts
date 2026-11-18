import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { AliasAutomationRuleReferences } from './alias-automation-rule-references.js';

/** An automation rule (ADR-0085) that names a topic: its id, its name (configuration, never in an event or a log), whether it runs, and where it names it. */
export interface TopicAutomationRuleReference {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  /** A `TOPIC` condition (`IS` or `IS_NOT`, of `all` or `any`) on the topic, or an `ALIAS` condition on an alias that points at it (ADR-0116 §14). */
  readonly byCondition: boolean;
  /** A «Cambiar tema» action (`SET_TOPIC`) to the topic. */
  readonly byAction: boolean;
}

/** A rule (ADR-0085) that names an alias of a product group in a condition (ADR-0116 §14): its id, its name (configuration) and whether it runs. */
export type TopicAutomationRuleAliasReference = Pick<TopicAutomationRuleReference, 'id' | 'name' | 'enabled'>;

/**
 * ADR-0115 §2: the automation rules of a product that name a topic, and their cleanup when the topic is deleted: the conditions and actions on it are removed and the
 * rule is paused. A deleted topic also removes the aliases that point at it (ADR-0116 §10), so the same port lists and cleans the rules that name them (§14). The automations context implements it (`AutomationRuleTopicReferences`, bound through its `AutomationRuleStoreModule`): products never reads rules
 * itself. `forget` joins the unit of work it is called in. Ids are canonical text.
 */
export interface TopicAutomationRuleReferences extends AliasAutomationRuleReferences {
  /** Every rule of the product naming the topic, enabled or not, in no particular order. */
  listNaming(productId: string, topicId: string): Promise<readonly TopicAutomationRuleReference[]>;
  /** Removes the topic from every rule of the product that names it, pausing each, with their events. */
  forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
  /** Every rule of the product naming any of the aliases in a condition, enabled or not, once each, in no particular order. */
  listNamingAliases(productId: string, aliasIds: readonly string[]): Promise<readonly TopicAutomationRuleAliasReference[]>;
}
