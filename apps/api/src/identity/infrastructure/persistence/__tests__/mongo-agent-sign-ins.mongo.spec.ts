import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AgentSignInSchema } from '../agent-sign-in.schema.js';
import type { AgentSignInDoc } from '../agent-sign-in.schema.js';
import { MongoAgentSignIns } from '../mongo-agent-sign-ins.js';
import { agentSignInsContract } from './agent-sign-ins.contract.js';

describe('MongoAgentSignIns', () => {
  let db: TestDatabase;
  let model: Model<AgentSignInDoc>;
  let signIns: MongoAgentSignIns;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentSignInDoc>('AgentSignIn', AgentSignInSchema);
    await model.init();
    signIns = new MongoAgentSignIns(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  agentSignInsContract(() => Promise.resolve({ signIns, reset: async () => void (await model.deleteMany({})) }));

  // A strict Mongoose schema drops a field it does not declare without a word: only reading the stored row proves the instant is kept.
  it('stores the tenant, the agent, the identity and the instant, nothing else', async () => {
    await model.deleteMany({});
    const at = new Date(Date.UTC(2026, 10, 7, 9));
    await signIns.record('00000000-0000-7000-8000-0000000000b1', { provider: 'google', subject: 'g-1' }, at);
    const stored = await model.find({}).lean();
    expect(stored).toHaveLength(1);
    expect(Object.keys(stored[0] ?? {}).sort()).toEqual(['_id', 'agentId', 'lastSignInAt', 'provider', 'subject', 'tenantId']);
    expect(stored[0]?.lastSignInAt).toEqual(at);
  });

  it('holds one row per identity of an agent: the unique index leads with the tenant', async () => {
    const indexes = await model.collection.indexes();
    expect(indexes.find((index) => index.unique === true)?.key).toEqual({ tenantId: 1, agentId: 1, provider: 1, subject: 1 });
  });
});
