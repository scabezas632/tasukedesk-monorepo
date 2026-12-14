import type { Option } from '../../../shared/kernel/result.js';

/** The customer notice a rule holds, as it is when the notice runs. */
export interface AutomationRuleNotice {
  /** Validated when the admin saved it: the allowed fields only (`AUTOMATION_NOTICE_FIELDS`). */
  readonly template: string;
  /**
   * The rule runs on «escalation created» (ADR-0085 §9): its notice stands for the ADR-0053 escalation notice and keeps its guards (the open escalation, the
   * ticket not solved nor closed, one per ticket every 24 hours).
   */
  readonly onEscalation: boolean;
  /** The rule runs by time, not on an event (ADR-0145 §3): its notice may remind the customer of fields the ticket was already asked for. */
  readonly byTime: boolean;
}

/**
 * Asked of the automations context (ADR-0085 §3, §6) when a rule's customer notice runs: the notice of that rule of the product, while the rule is ON and
 * still holds the notice; `None` otherwise (turned off, edited without it, deleted, of another product).
 */
export interface AutomationNoticeTemplateDirectory {
  noticeOf(productId: string, ruleId: string): Promise<Option<AutomationRuleNotice>>;
}
