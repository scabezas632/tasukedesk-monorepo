import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AgentSchema } from '../../../identity/infrastructure/persistence/agent.schema.js';
import type { AgentDoc } from '../../../identity/infrastructure/persistence/agent.schema.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TenantAgentsByEmail } from '../agents-by-email.directory.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const OLD = '00000000-0000-7000-8000-0000000000a2';
const TWIN_A = '00000000-0000-7000-8000-0000000000a3';
const TWIN_B = '00000000-0000-7000-8000-0000000000a4';
const agent = (id: string, email: string, active = true) => ({ _id: toBinary(id), version: 1, displayName: 'x', email, active, tenantAdmin: false, identities: [], memberships: [] });

/** ADR-0054 §5 on a real replica set: the active agent of the organization with an e-mail, and nobody when it names none or several. */
describe('TenantAgentsByEmail', () => {
  let db: TestDatabase;
  let model: Model<AgentDoc>;
  let agents: TenantAgentsByEmail;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AgentDoc>('Agent', AgentSchema);
    await model.init();
    agents = new TenantAgentsByEmail(scoped(model));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
    await inTenant(TEST_TENANT_ID, () => scoped(model).create([agent(ADA, 'ada@acme.example.com'), agent(OLD, 'old@acme.example.com', false), agent(TWIN_A, 'twin@acme.example.com'), agent(TWIN_B, 'twin@acme.example.com')]));
  });

  it('finds the active agent with the e-mail', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => agents.activeAgentIdByEmail('ada@acme.example.com'))).toBe(ADA);
  });

  it.each([
    ['a deactivated agent', 'old@acme.example.com'],
    ['an e-mail two agents share', 'twin@acme.example.com'],
    ['an e-mail no agent has', 'nobody@acme.example.com'],
  ])('finds nobody for %s', async (_, email) => {
    expect(await inTenant(TEST_TENANT_ID, () => agents.activeAgentIdByEmail(email))).toBeUndefined();
  });

  it('never finds an agent of another organization', async () => {
    expect(await inTenant(OTHER_TENANT_ID, () => agents.activeAgentIdByEmail('ada@acme.example.com'))).toBeUndefined();
  });
});
