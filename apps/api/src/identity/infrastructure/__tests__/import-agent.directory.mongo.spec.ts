import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { IdentityImportAgentDirectory } from '../import-agent.directory.js';
import { AgentSchema } from '../persistence/agent.schema.js';
import type { AgentDoc } from '../persistence/agent.schema.js';

const ADA = '00000000-0000-7000-8000-0000000000e1';
const GONE = '00000000-0000-7000-8000-0000000000e2';

describe('IdentityImportAgentDirectory (ADR-0078 §4: the agent a source address matched)', () => {
  let db: TestDatabase;
  let model: Model<AgentDoc>;
  let directory: IdentityImportAgentDirectory;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentDoc>('Agent', AgentSchema);
    await model.init();
    directory = new IdentityImportAgentDirectory(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  const agent = (id: string, email: string | null, active = true, tenantId = TEST_TENANT_ID): Record<string, unknown> => ({
    _id: toBinary(id), version: 1, tenantId: toBinary(tenantId), displayName: 'Ada', email, active, tenantAdmin: false, identities: [], memberships: [],
  });

  it('answers the agent with that address, active or deactivated, whatever the letter case', async () => {
    await model.collection.insertMany([agent(ADA, 'ada@acme.example.com'), agent(GONE, 'former@acme.example.com', false)]);
    expect((await directory.findByEmail(' Ada@ACME.example.com ')).unwrap()).toEqual({ agentId: ADA, active: true });
    expect((await directory.findByEmail('former@acme.example.com')).unwrap()).toEqual({ agentId: GONE, active: false });
  });

  it('prefers the one active agent when a deactivated one had the same address, and answers nobody when the address stays ambiguous', async () => {
    await model.collection.insertMany([
      agent(ADA, 'shared@acme.example.com'),
      agent(GONE, 'shared@acme.example.com', false),
      agent('00000000-0000-7000-8000-0000000000e3', 'twice@acme.example.com'),
      agent('00000000-0000-7000-8000-0000000000e4', 'twice@acme.example.com'),
    ]);
    expect((await directory.findByEmail('shared@acme.example.com')).unwrap()).toEqual({ agentId: ADA, active: true });
    expect((await directory.findByEmail('twice@acme.example.com')).isNone()).toBe(true);
  });

  it('answers nobody for an unknown or blank address, or an agent of another organization', async () => {
    await model.collection.insertMany([agent(ADA, null), agent(GONE, 'other@acme.example.com', true, OTHER_TENANT_ID)]);
    for (const address of ['nobody@acme.example.com', '  ', 'other@acme.example.com']) expect((await directory.findByEmail(address)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await directory.findByEmail('other@acme.example.com')).isSome()).toBe(true));
  });
});
