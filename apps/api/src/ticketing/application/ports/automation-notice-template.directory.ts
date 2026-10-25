import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the automations context (ADR-0085 §3, §6) when a rule's customer notice runs: the template of the notice of that rule of the product, while the
 * rule is ON and still holds the notice; `None` otherwise (turned off, edited without it, deleted, of another product). The template was validated when the
 * admin saved it: the allowed fields only (`AUTOMATION_NOTICE_FIELDS`).
 */
export interface AutomationNoticeTemplateDirectory {
  templateOf(productId: string, ruleId: string): Promise<Option<string>>;
}
