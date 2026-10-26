import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AutomationRuleRunSchema, AutomationTicketTallySchema } from '../automation-rule-run.schema.js';
import type { AutomationRuleRunDoc, AutomationTicketTallyDoc } from '../automation-rule-run.schema.js';
import { MongoAutomationRuleRunLog, MongoAutomationTicketTally } from '../mongo-automation-rule-runs.js';
import { automationRuleRunsContract } from './automation-rule-runs.contract.js';

describe('MongoAutomationRuleRunLog and MongoAutomationTicketTally', () => {
  let db: TestDatabase;
  let runs: Model<AutomationRuleRunDoc>;
  let tallies: Model<AutomationTicketTallyDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    runs = db.connection.model<AutomationRuleRunDoc>('AutomationRuleRun', AutomationRuleRunSchema);
    tallies = db.connection.model<AutomationTicketTallyDoc>('AutomationTicketTally', AutomationTicketTallySchema);
    await Promise.all([runs.init(), tallies.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  automationRuleRunsContract(() =>
    Promise.resolve({
      runs: new MongoAutomationRuleRunLog(scoped(runs)),
      tally: new MongoAutomationTicketTally(scoped(tallies)),
      reset: async () => {
        await Promise.all([runs.deleteMany({}), tallies.deleteMany({})]);
      },
    }),
  );

  it('indexes the history of a rule after the tenant, newest first, and one run per rule and event', async () => {
    const keys = (await runs.collection.indexes()).map((index) => [Object.keys(index.key).join(','), index.unique === true]);
    expect(keys).toEqual(expect.arrayContaining([['tenantId,ruleId,_id', false], ['tenantId,ruleId,triggerEventId', true]]));
  });

  it('deletes a run 90 days after it ran (decision of 2026-10-24): a TTL index on its instant', async () => {
    const ttl = (await runs.collection.indexes()).find((index) => Object.keys(index.key).join(',') === 'ranAt');
    expect(ttl?.expireAfterSeconds).toBe(90 * 86_400);
  });
});
