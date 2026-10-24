import { DomainError } from '../../shared/kernel/domain-error.js';

/** The input of an automation rule the API names when it refuses it (ADR-0085 §1-§3). */
export type AutomationRuleField = 'productId' | 'name' | 'trigger' | 'conditions' | 'actions' | 'stopProcessing' | 'enabled';

/**
 * Why: missing, too long, not of an allowed form, out of its range, too many, a field set twice, a `{{ … }}` outside the allowed set of a customer notice
 * (golden rule 1), or a broken one.
 */
export type AutomationRuleFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'OUT_OF_RANGE' | 'TOO_MANY' | 'DUPLICATE' | 'UNKNOWN_FIELD' | 'MALFORMED';

/** ADR-0085: a rule breaks a rule of its own shape. Names the part and a fixed reason, never what was typed (golden rule 7). */
export class InvalidAutomationRuleError extends DomainError {
  readonly code = 'INVALID_AUTOMATION_RULE';
  constructor(
    readonly field: AutomationRuleField,
    readonly reason: AutomationRuleFieldReason,
  ) {
    super(`Invalid automation rule: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0085 §7: a new order of the rules must hold every rule of the product exactly once, and nothing else. */
export class AutomationRuleOrderMismatchError extends DomainError {
  readonly code = 'AUTOMATION_RULE_ORDER_MISMATCH';
  constructor() {
    super('The order must list every automation rule of the product exactly once', { problemField: { field: 'ruleIds' } });
  }
}
