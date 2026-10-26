import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and the example as they were when it was written, never imported from code that may change. */
const PRODUCTS = 'products';
const RULES = 'automation_rules';
const ORDERS = 'automation_rule_orders';
const SEEDS = 'automation_example_seeds';
const EXAMPLE = {
  name: 'Cerrar los resueltos tras 4 días',
  enabled: false,
  trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
  stopProcessing: false,
};

interface ProductRow {
  _id: Binary;
  tenantId: Binary;
}

interface SeedRow {
  _id: Binary;
  tenantId: Binary;
  ruleId: Binary;
  seededAt: Date | null;
}

interface OrderRow {
  _id: Binary;
  tenantId: Binary;
  version: number;
  ruleIds: Binary[];
}

const isDuplicateKey = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
const sameId = (a: Binary, b: Binary): boolean => Buffer.from(a.buffer).equals(Buffer.from(b.buffer));

/** Appends the rule to the product's list, a new version of it (the order is versioned for the reorders of the panel); nothing when it is there already. */
async function appendToOrder(db: MigrationDb, product: ProductRow, ruleId: Binary): Promise<void> {
  const orders = db.collection<OrderRow>(ORDERS);
  for (;;) {
    const order = await orders.findOne({ _id: product._id });
    if (order === null) {
      try {
        await orders.insertOne({ _id: product._id, tenantId: product.tenantId, version: 1, ruleIds: [ruleId] });
        return;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        continue; // created meanwhile: read it again
      }
    }
    if (order.ruleIds.some((id) => sameId(id, ruleId))) return;
    const { matchedCount } = await orders.updateOne({ _id: product._id, version: order.version }, { $push: { ruleIds: ruleId }, $inc: { version: 1 } });
    if (matchedCount === 1) return;
  }
}

/**
 * ADR-0085 §8: every product that exists gets the example rule «Cerrar los resueltos tras 4 días», DISABLED and last in its list (a new product gets it from
 * the handler of its creation, `SeedExampleRules`). The product is marked in `automation_example_seeds` (`_id` = the product), and the mark outlives the rule:
 * a product marked is never seeded again, so a rerun adds nothing and an example the admin deleted never comes back. The mark is written first, with the id
 * of the rule to write and no `seededAt`, so a run that dies half way leaves a mark the next run finishes with the same rule. No event is recorded for the
 * rule, as for every migration.
 */
export const automationAutoCloseExample: Migration = {
  id: '2026-10-25-002-automation-auto-close-example',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    const seeds = db.collection<SeedRow>(SEEDS);
    const rules = db.collection(RULES);
    const ids = new UuidV7IdGenerator();
    for await (const product of db.collection<ProductRow>(PRODUCTS).find({}, { projection: { _id: 1, tenantId: 1 } })) {
      const now = new Date();
      await seeds.updateOne({ _id: product._id }, { $setOnInsert: { tenantId: product.tenantId, ruleId: toBinary(ids.next()), seededAt: null } }, { upsert: true });
      const seed = await seeds.findOne({ _id: product._id });
      if (seed === null || seed.seededAt !== null) continue;
      await rules.updateOne(
        { _id: seed.ruleId },
        { $setOnInsert: { version: 1, tenantId: product.tenantId, productId: product._id, ...EXAMPLE, createdAt: now, updatedAt: now } },
        { upsert: true },
      );
      await appendToOrder(db, product, seed.ruleId);
      await seeds.updateOne({ _id: product._id }, { $set: { seededAt: now } });
    }
  },
};
