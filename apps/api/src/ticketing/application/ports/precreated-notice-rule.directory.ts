/** The pre-created rules of a product that replaced its acknowledgement (ADR-0050) and its escalation notice (ADR-0053), ADR-0085 §9. */
export interface PrecreatedNoticeRules {
  readonly acknowledgementRuleId: string;
  readonly escalationNoticeRuleId: string;
}

/**
 * Which rules of a product replaced its old notices (ADR-0085 §9), deleted since or not: `undefined` for a product that has not got them yet. Implemented by
 * the automations context, from the mark of the product's seeding.
 */
export interface PrecreatedNoticeRuleDirectory {
  noticeRulesOf(productId: string): Promise<PrecreatedNoticeRules | undefined>;
}
