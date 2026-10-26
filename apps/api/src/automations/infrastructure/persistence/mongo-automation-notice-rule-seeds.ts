import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AutomationNoticeRuleSeeds, SeededNoticeRules } from '../../domain/automation-notice-rules.js';
import type { AutomationNoticeRuleSeedDoc } from './automation-notice-rule-seed.schema.js';

/** `automation_notice_rule_seeds` behind the tenant chokepoint: one mark per product, its id the product's, inside the unit of work that seeds it. */
export class MongoAutomationNoticeRuleSeeds implements AutomationNoticeRuleSeeds {
  constructor(private readonly seeds: TenantScopedCollection<AutomationNoticeRuleSeedDoc>) {}

  async isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    if (product === undefined) return false;
    return (await this.seeds.findOne({ _id: toBinary(product) })) !== null;
  }

  async markSeeded(productId: string, rules: SeededNoticeRules, at: Date): Promise<void> {
    await this.seeds.create([{ _id: toBinary(productId), acknowledgementRuleId: toBinary(rules.acknowledgementRuleId), escalationNoticeRuleId: toBinary(rules.escalationNoticeRuleId), seededAt: at }]);
  }

  async seededRulesOf(productId: string): Promise<SeededNoticeRules | undefined> {
    const product = canonicalUuid(productId);
    if (product === undefined) return undefined;
    const seed = await this.seeds.findOne({ _id: toBinary(product) });
    if (seed === null || seed.seededAt === null) return undefined;
    return { acknowledgementRuleId: fromBinary(seed.acknowledgementRuleId), escalationNoticeRuleId: fromBinary(seed.escalationNoticeRuleId) };
  }
}
