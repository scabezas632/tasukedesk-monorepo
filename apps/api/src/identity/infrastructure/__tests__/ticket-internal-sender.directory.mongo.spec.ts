import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ActorRefAssembler } from '../../application/actor-ref.assembler.js';
import { AgentSchema } from '../persistence/agent.schema.js';
import type { AgentDoc } from '../persistence/agent.schema.js';
import { TicketInternalSenderDirectory } from '../ticket-internal-sender.directory.js';

const ADA = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';

describe('TicketInternalSenderDirectory (ADR-0048 §4: an agent writing by e-mail)', () => {
  let db: TestDatabase;
  let model: Model<AgentDoc>;
  let directory: TicketInternalSenderDirectory;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentDoc>('Agent', AgentSchema);
    await model.init();
    directory = new TicketInternalSenderDirectory(scoped(model), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([TEAM]) }));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  const agent = (id: string, email: string, active = true, tenantId = TEST_TENANT_ID): Record<string, unknown> => ({
    _id: toBinary(id), version: 1, tenantId: toBinary(tenantId), displayName: 'Ada', email, active, tenantAdmin: false, identities: [], memberships: [{ productId: toBinary(PRODUCT), role: 'AGENT' }],
  });

  it('answers the active agent with that address as the actor of its requests, roles and teams from Tasuke', async () => {
    await model.collection.insertOne(agent(ADA, 'ada@acme.example.com'));
    expect((await directory.activeAgentByEmail('Ada@acme.example.com')).unwrap()).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] });
  });

  it('answers nobody for an inactive agent, an unknown address, an ambiguous one, or an agent of another organization', async () => {
    await model.collection.insertMany([
      agent(ADA, 'gone@acme.example.com', false),
      agent('00000000-0000-7000-8000-0000000000e2', 'twice@acme.example.com'),
      agent('00000000-0000-7000-8000-0000000000e3', 'twice@acme.example.com'),
      agent('00000000-0000-7000-8000-0000000000e4', 'other@acme.example.com', true, OTHER_TENANT_ID),
    ]);
    for (const address of ['gone@acme.example.com', 'nobody@acme.example.com', 'twice@acme.example.com', 'other@acme.example.com']) expect((await directory.activeAgentByEmail(address)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await directory.activeAgentByEmail('other@acme.example.com')).isSome()).toBe(true));
  });
});
