import type { StoppedAutomationRule, WorkflowAutomationRules } from '../../products/application/ports/workflow-automation-rules.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import { isStatusAction } from '../domain/automation-rule.js';
import { statusesLosingAction } from '../domain/automation-status-flow.js';
import type { AutomationFlow } from '../domain/automation-status-flow.js';

/**
 * Implements the products port `WorkflowAutomationRules` (ADR-0144 §5): the ENABLED rules of a product whose status action works from some status in the current
 * version of its flow and not in a draft. Where an action works is the domain's to say (`automation-status-flow.ts`), the same as when a rule is saved.
 */
export class AutomationRuleWorkflowCheck implements WorkflowAutomationRules {
  constructor(private readonly rules: Pick<AutomationRuleRepository, 'listByProduct'>) {}

  async listStoppedBy(productId: string, current: AutomationFlow, draft: AutomationFlow): Promise<readonly StoppedAutomationRule[]> {
    return (await this.rules.listByProduct(productId)).flatMap((rule): StoppedAutomationRule[] => {
      const action = rule.actions.find(isStatusAction);
      if (!rule.enabled || action === undefined) return [];
      const statusIds = statusesLosingAction(current, draft, { trigger: rule.trigger, conditions: rule.conditions, action });
      return statusIds.length === 0 ? [] : [{ id: rule.id, name: rule.name, statusIds }];
    });
  }
}
