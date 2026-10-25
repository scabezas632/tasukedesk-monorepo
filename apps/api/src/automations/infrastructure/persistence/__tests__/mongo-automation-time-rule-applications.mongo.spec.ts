import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AutomationTimeRuleApplicationSchema } from '../automation-time-rule-application.schema.js';
import type { AutomationTimeRuleApplicationDoc } from '../automation-time-rule-application.schema.js';
import { MongoAutomationTimeRuleApplications } from '../mongo-automation-time-rule-applications.js';
import { automationTimeRuleApplicationsContract } from './automation-time-rule-applications.contract.js';

describe('MongoAutomationTimeRuleApplications', () => {
  let db: TestDatabase;
  let model: Model<AutomationTimeRuleApplicationDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AutomationTimeRuleApplicationDoc>('AutomationTimeRuleApplication', AutomationTimeRuleApplicationSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  automationTimeRuleApplicationsContract(() =>
    Promise.resolve({
      applications: new MongoAutomationTimeRuleApplications(scoped(model)),
      reset: async () => {
        await model.deleteMany({});
      },
    }),
  );

  it('indexes one application per rule and ticket after the tenant, and the applications of a ticket', async () => {
    const keys = (await model.collection.indexes()).map((index) => [Object.keys(index.key).join(','), index.unique === true]);
    expect(keys).toEqual(expect.arrayContaining([['tenantId,ruleId,ticketId', true], ['tenantId,ticketId', false]]));
  });
});
