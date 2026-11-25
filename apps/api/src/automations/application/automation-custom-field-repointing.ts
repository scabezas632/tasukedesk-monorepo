import type { CustomFieldIdRewrite, CustomFieldUnificationAutomations } from '../../products/application/ports/custom-field-unification-stores.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';

/**
 * Implements the products port `CustomFieldUnificationAutomations` (ADR-0120 §5 «Unificar») for the automations context: the rules of the product whose
 * `CUSTOM_FIELD` conditions name the field of the product name the organization field instead, through the rule aggregate (each one records its update, which
 * the audit trail keeps). A product has a few rules, so they are read whole. Idempotent: a repointed rule names the field no more.
 */
export class AutomationCustomFieldRepointing implements CustomFieldUnificationAutomations {
  constructor(private readonly rules: AutomationRuleRepository) {}

  async rewriteConditions(productId: string, rewrite: CustomFieldIdRewrite, ctx: DomainContext): Promise<Result<number, ConcurrencyError>> {
    let changed = 0;
    for (const rule of await this.rules.listByProduct(productId)) {
      if (!rule.repointCustomField(rewrite.from, rewrite.to, ctx)) continue;
      const saved = await this.rules.save(rule);
      if (saved.isErr()) return saved;
      changed += 1;
    }
    return Ok(changed);
  }
}
