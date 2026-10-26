import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AutomationExampleSeeds } from '../../domain/automation-rule-examples.js';
import type { AutomationExampleSeedDoc } from './automation-example-seed.schema.js';

/** `automation_example_seeds` behind the tenant chokepoint: one mark per product, its id the product's, inside the unit of work that seeds it. */
export class MongoAutomationExampleSeeds implements AutomationExampleSeeds {
  constructor(private readonly seeds: TenantScopedCollection<AutomationExampleSeedDoc>) {}

  async isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    if (product === undefined) return false;
    return (await this.seeds.findOne({ _id: toBinary(product) })) !== null;
  }

  async markSeeded(productId: string, ruleId: string, at: Date): Promise<void> {
    await this.seeds.create([{ _id: toBinary(productId), ruleId: toBinary(ruleId), seededAt: at }]);
  }
}
