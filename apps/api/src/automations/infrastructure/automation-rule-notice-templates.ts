import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { AutomationNoticeTemplateDirectory } from '../../ticketing/application/ports/automation-notice-template.directory.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';

/**
 * Implements ticketing's port (ADR-0085 §3): the template of the customer notice of a rule of THE product, read when the notice runs, while the rule is on and
 * still holds the notice. A rule turned off, edited without it or deleted since its run sends nothing.
 */
export class AutomationRuleNoticeTemplates implements AutomationNoticeTemplateDirectory {
  constructor(private readonly rules: AutomationRuleRepository) {}

  async templateOf(productId: string, ruleId: string): Promise<Option<string>> {
    const found = await this.rules.findById(ruleId);
    if (found.isNone()) return None;
    const rule = found.unwrap();
    if (rule.productId !== productId || !rule.enabled) return None;
    // A rule holds one customer notice at most: the domain refuses a second one as DUPLICATE when it is saved (`SINGLE_ACTIONS`).
    const notice = rule.actions.find((action) => action.type === 'SEND_CUSTOMER_NOTICE');
    return notice === undefined ? None : Some(notice.template);
  }
}
