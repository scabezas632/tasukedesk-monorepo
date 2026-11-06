import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AgentAvatarCleanupSchema } from '../agent-avatar-cleanup.schema.js';
import type { AgentAvatarCleanupDoc } from '../agent-avatar-cleanup.schema.js';
import { MongoAgentAvatarCleanups } from '../mongo-agent-avatar-cleanups.js';
import { agentAvatarCleanupsContract } from './agent-avatar-cleanups.contract.js';

describe('MongoAgentAvatarCleanups', () => {
  let db: TestDatabase;
  let model: Model<AgentAvatarCleanupDoc>;
  let cleanups: MongoAgentAvatarCleanups;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentAvatarCleanupDoc>('AgentAvatarCleanup', AgentAvatarCleanupSchema);
    await model.init();
    cleanups = new MongoAgentAvatarCleanups(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  agentAvatarCleanupsContract(() => Promise.resolve({ cleanups, reset: async () => void (await model.deleteMany({})) }));

  it('keeps each tenant to its own rows, and stores ids and a date only', async () => {
    await model.deleteMany({});
    const at = new Date(Date.UTC(2026, 10, 6));
    await inTenant(OTHER_TENANT_ID, () => cleanups.note({ tenantId: OTHER_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000b1', version: 2 }, at));
    expect(await cleanups.due(new Date(at.getTime() + 1), 10)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => cleanups.due(new Date(at.getTime() + 1), 10))).toEqual([{ tenantId: OTHER_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000b1', version: 2 }]);
    const [stored] = await model.find({}).lean();
    expect(Object.keys(stored ?? {}).sort()).toEqual(['_id', 'agentId', 'notedAt', 'storageId', 'tenantId', 'version']);
    expect(TEST_TENANT_ID).not.toBe(OTHER_TENANT_ID);
  });
});
