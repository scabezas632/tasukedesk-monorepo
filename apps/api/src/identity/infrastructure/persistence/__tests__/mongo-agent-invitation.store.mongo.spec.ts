import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AgentInvitationSchema } from '../agent-invitation.schema.js';
import type { AgentInvitationDoc } from '../agent-invitation.schema.js';
import { MongoAgentInvitationStore } from '../mongo-agent-invitation.store.js';
import { agentInvitationStoreContract } from './agent-invitation.store.contract.js';

describe('MongoAgentInvitationStore', () => {
  let db: TestDatabase;
  let model: Model<AgentInvitationDoc>;
  let store: MongoAgentInvitationStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentInvitationDoc>('AgentInvitation', AgentInvitationSchema);
    await model.init();
    store = new MongoAgentInvitationStore(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });

  agentInvitationStoreContract(() => Promise.resolve({ store, reset: async () => void (await model.deleteMany({})) }));

  it('keeps the digest only, one invitation per agent, and lets the database drop an expired one by TTL', async () => {
    await model.deleteMany({});
    const expiresAt = new Date(Date.now() + 72 * 3_600_000);
    const invitation = {
      digest: 'f'.repeat(64),
      id: '00000000-0000-7000-8000-0000000000f1',
      agentId: '00000000-0000-7000-8000-0000000000a1',
      providerId: '00000000-0000-7000-8000-0000000000c1',
      issuedBy: '00000000-0000-7000-8000-0000000000a9',
      createdAt: new Date(),
      expiresAt,
    };
    expect((await store.issue(invitation)).isOk()).toBe(true);
    expect(await model.find().lean()).toEqual([expect.objectContaining({ _id: 'f'.repeat(64), expiresAt })]);
    const indexes = await model.collection.indexes();
    expect(indexes.some((index) => index.key['expiresAt'] === 1 && index.expireAfterSeconds === 0)).toBe(true);
    expect(indexes.some((index) => JSON.stringify(index.key) === '{"tenantId":1,"agentId":1}' && index.unique === true)).toBe(true);
  });
});
