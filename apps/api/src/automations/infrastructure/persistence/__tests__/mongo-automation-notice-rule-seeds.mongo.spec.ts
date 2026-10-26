import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { AutomationNoticeRuleSeedSchema } from '../automation-notice-rule-seed.schema.js';
import type { AutomationNoticeRuleSeedDoc } from '../automation-notice-rule-seed.schema.js';
import { MongoAutomationNoticeRuleSeeds } from '../mongo-automation-notice-rule-seeds.js';
import { automationNoticeRuleSeedsContract } from './automation-notice-rule-seeds.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000ac';

describe('MongoAutomationNoticeRuleSeeds', () => {
  let db: TestDatabase;
  let model: Model<AutomationNoticeRuleSeedDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AutomationNoticeRuleSeedDoc>('AutomationNoticeRuleSeed', AutomationNoticeRuleSeedSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  automationNoticeRuleSeedsContract(() =>
    Promise.resolve({
      seeds: new MongoAutomationNoticeRuleSeeds(scoped(model)),
      reset: async () => {
        await model.deleteMany({});
      },
    }),
  );

  it('names no rules for a mark the migration left half way (no seededAt yet)', async () => {
    const seeds = new MongoAutomationNoticeRuleSeeds(scoped(model));
    await scoped(model).create([{ _id: toBinary(PRODUCT), acknowledgementRuleId: toBinary(PRODUCT), escalationNoticeRuleId: toBinary(PRODUCT), seededAt: null }]);
    expect(await seeds.isSeeded(PRODUCT)).toBe(true);
    expect(await seeds.seededRulesOf(PRODUCT)).toBeUndefined();
  });
});
