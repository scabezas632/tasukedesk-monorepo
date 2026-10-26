import type { PrecreatedNoticeRuleDirectory, PrecreatedNoticeRules } from '../../ticketing/application/ports/precreated-notice-rule.directory.js';
import type { AutomationNoticeRuleSeeds } from '../domain/automation-notice-rules.js';

/** Implements ticketing's port (ADR-0085 §9): the rules a product's acknowledgement and escalation notice became, as the mark of its seeding names them. */
export class AutomationPrecreatedNoticeRules implements PrecreatedNoticeRuleDirectory {
  constructor(private readonly seeds: AutomationNoticeRuleSeeds) {}

  noticeRulesOf(productId: string): Promise<PrecreatedNoticeRules | undefined> {
    return this.seeds.seededRulesOf(productId);
  }
}
