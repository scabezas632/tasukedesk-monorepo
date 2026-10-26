import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AUTOMATION_EXAMPLE_SEEDS_COLLECTION = 'automation_example_seeds';

/**
 * A product that got its example rules (ADR-0085 §8): `_id` is the product id, so a product is marked once. It outlives the rule: an example the admin
 * deleted is never seeded again. `seededAt` is `null` only while the migration of the existing products is half way through one product (it marks first,
 * with the id of the rule it is about to write, so a rerun writes the same rule).
 */
export interface AutomationExampleSeedDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ruleId: Binary;
  seededAt: Date | null;
}

export const AutomationExampleSeedSchema = new Schema<AutomationExampleSeedDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ruleId: { type: Schema.Types.UUID, required: true },
    seededAt: { type: Date, required: false, default: null },
  },
  { collection: AUTOMATION_EXAMPLE_SEEDS_COLLECTION, versionKey: false, timestamps: false },
);
