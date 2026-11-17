import type { TopicAutomationRuleReference, TopicAutomationRuleReferences } from '../../products/application/ports/topic-automation-rule-references.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';

/**
 * Implements the products port `TopicAutomationRuleReferences` (ADR-0114 §2): the rules of a product that name a topic in a `TOPIC` condition or a `SET_TOPIC`
 * action, read with the product's rules (`listByProduct`). A delete removes those parts through the aggregate (`forgetTopic`, which pauses the rule) and saves each
 * with its events in the unit of work it is called in.
 */
export class AutomationRuleTopicReferences implements TopicAutomationRuleReferences {
  constructor(private readonly rules: AutomationRuleRepository) {}

  async listNaming(productId: string, topicId: string): Promise<readonly TopicAutomationRuleReference[]> {
    const topic = canonicalUuid(topicId);
    if (topic === undefined) return [];
    return (await this.naming(productId, topic)).map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, ...rule.topicReference(topic) }));
  }

  async forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    const topic = canonicalUuid(topicId);
    if (topic === undefined) return Ok(undefined);
    for (const rule of await this.naming(productId, topic)) {
      rule.forgetTopic(topic, ctx);
      const saved = await this.rules.save(rule);
      if (saved.isErr()) return saved;
    }
    return Ok(undefined);
  }

  private async naming(productId: string, topicId: string): Promise<AutomationRule[]> {
    const rules = await this.rules.listByProduct(productId);
    return rules.filter((rule) => {
      const { byCondition, byAction } = rule.topicReference(topicId);
      return byCondition || byAction;
    });
  }
}
