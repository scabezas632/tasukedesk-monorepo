import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AUTOMATION_NOTICE_RULE_SEEDS_COLLECTION = 'automation_notice_rule_seeds';

/**
 * A product that got its pre-created notice rules (ADR-0085 §9): `_id` is the product id, so a product is marked once. It outlives the rules: one the admin
 * deleted is never seeded again. It names both rules, by what they replace. `seededAt` is `null` only while the migration of the existing products is half
 * way through one product (it marks first, with the ids of the rules it is about to write, so a rerun writes the same rules).
 */
export interface AutomationNoticeRuleSeedDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  acknowledgementRuleId: Binary;
  escalationNoticeRuleId: Binary;
  seededAt: Date | null;
  /**
   * ADR-0095 sections 6 and 10: «Aviso al mover» and «Aviso al dividir», added to the mark of a product seeded before them (by `SeedExampleRules` or the
   * migration `2026-11-14-001`). `productChangeSeededAt` is `null` only while that migration is half way through the product.
   */
  moveNoticeRuleId?: Binary;
  splitNoticeRuleId?: Binary;
  productChangeSeededAt?: Date | null;
}

export const AutomationNoticeRuleSeedSchema = new Schema<AutomationNoticeRuleSeedDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    acknowledgementRuleId: { type: Schema.Types.UUID, required: true },
    escalationNoticeRuleId: { type: Schema.Types.UUID, required: true },
    seededAt: { type: Date, required: false, default: null },
    moveNoticeRuleId: { type: Schema.Types.UUID, required: false },
    splitNoticeRuleId: { type: Schema.Types.UUID, required: false },
    productChangeSeededAt: { type: Date, required: false },
  },
  { collection: AUTOMATION_NOTICE_RULE_SEEDS_COLLECTION, versionKey: false, timestamps: false },
);
