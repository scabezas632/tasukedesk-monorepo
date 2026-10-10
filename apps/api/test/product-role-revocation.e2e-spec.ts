import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { RevokeProductRole } from '../src/identity/application/revoke-product-role.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import type { TeamRepository } from '../src/products/domain/team.repository.js';
import { TEAM_REPOSITORY } from '../src/products/products.tokens.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { helpDeskOf } from './support/help-desk.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });

/** ADR-0017 across contexts: revoking a product role in identity takes the agent out of that product's teams. */
describe('revoking a product role through the app', () => {
  let testApp: TestApp;
  let dispatcher: InProcessEventDispatcher;
  let connection: Connection;
  let teams: TeamRepository;
  let audit: AuditEntryRepository;

  beforeAll(async () => {
    // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
    testApp = await createTestApp({ clock: new FakeClock(new Date('2036-01-01T00:00:00.000Z')), ids: new FakeIdGenerator() });
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand: deterministic
    connection = testApp.get<Connection>(MONGO_CONNECTION);
    teams = testApp.get<TeamRepository>(TEAM_REPOSITORY);
    audit = testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'teams', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
    await clearDirectory(testApp); // the identities of the agents just deleted (ADR-0030 §3)
  });

  /** A product with a help desk and an agent that holds a role in it and belongs to the help desk. */
  const aMember = async (prefix = 'IBU') => {
    const productId = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix, ownerMembership: false })).productId;
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada Lovelace' }));
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId, productId, role: 'AGENT' }));
    const teamId = await helpDeskOf(testApp, productId); // seeded by CreateProduct (ADR-0030)
    expectOk(await testApp.get(AddTeamMember).execute({ actor: adminOf(productId), teamId, agentId }));
    await dispatcher.drain();
    return { productId, agentId, teamId };
  };
  const membersOf = async (teamId: string): Promise<string[]> => (await teams.findById(teamId)).unwrap().toSnapshot().members;

  it('removes the agent from the teams of that product once the event is delivered, as the system, and audits it', async () => {
    const { productId, agentId, teamId } = await aMember();
    expectOk(await testApp.get(RevokeProductRole).execute({ actor: admin, agentId, productId }));
    expect(await membersOf(teamId)).toEqual([agentId]); // eventual consistency: nothing happens until the event is delivered

    await dispatcher.drain();

    expect(await membersOf(teamId)).toEqual([]);
    const entries = await audit.listByAggregate('Team', teamId);
    const removed = entries.find((e) => e.eventType === 'products.team-member-removed');
    expect(removed).toMatchObject({ actor: { type: 'SYSTEM', id: 'product-role-revoked' }, facts: { teamId, productId, agentId } });
  });

  it('delivers the same event twice with one effect: the inbox keeps the consumer idempotent', async () => {
    const { productId, agentId, teamId } = await aMember();
    expectOk(await testApp.get(RevokeProductRole).execute({ actor: admin, agentId, productId }));
    await dispatcher.drain();
    await connection.collection('outbox').updateMany({ type: 'identity.product-role-revoked' }, { $set: { status: 'pending', publishedAt: null } }); // redelivery
    await dispatcher.drain();
    expect(await membersOf(teamId)).toEqual([]);
    expect((await audit.listByAggregate('Team', teamId)).filter((e) => e.eventType === 'products.team-member-removed')).toHaveLength(1);
  });

  it('keeps an agent that was granted the role again before the event was delivered', async () => {
    const { productId, agentId, teamId } = await aMember();
    expectOk(await testApp.get(RevokeProductRole).execute({ actor: admin, agentId, productId }));
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId, productId, role: 'SUPERVISOR' }));
    await dispatcher.drain();
    expect(await membersOf(teamId)).toEqual([agentId]);
  });

  // The same invariant when the agent is deactivated: it holds no role anywhere, so it leaves every team of every product.
  it('removes a deactivated agent from the teams of every product, as the system, and audits it', async () => {
    const first = await aMember('IBU');
    const second = await aMember('FIN');
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId: first.agentId, productId: second.productId, role: 'AGENT' }));
    expectOk(await testApp.get(AddTeamMember).execute({ actor: adminOf(second.productId), teamId: second.teamId, agentId: first.agentId }));
    expectOk(await testApp.get(DeactivateAgent).execute({ actor: admin, agentId: first.agentId }));
    expect(await membersOf(first.teamId)).toEqual([first.agentId]); // eventual consistency: nothing happens until the event is delivered

    await dispatcher.drain();

    expect(await membersOf(first.teamId)).toEqual([]);
    expect(await membersOf(second.teamId)).toEqual([second.agentId]); // another agent of the second product stays
    const removed = (await audit.listByAggregate('Team', second.teamId)).find((e) => e.eventType === 'products.team-member-removed');
    expect(removed).toMatchObject({ actor: { type: 'SYSTEM', id: 'agent-deactivated' }, facts: { teamId: second.teamId, productId: second.productId, agentId: first.agentId } });
  });

  it('does not touch the teams of another product', async () => {
    const first = await aMember('IBU');
    const second = await aMember('FIN');
    expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId: first.agentId, productId: second.productId, role: 'AGENT' }));
    expectOk(await testApp.get(AddTeamMember).execute({ actor: adminOf(second.productId), teamId: second.teamId, agentId: first.agentId }));
    expectOk(await testApp.get(RevokeProductRole).execute({ actor: admin, agentId: first.agentId, productId: first.productId }));
    await dispatcher.drain();
    expect(await membersOf(first.teamId)).toEqual([]);
    expect(await membersOf(second.teamId)).toEqual(expect.arrayContaining([first.agentId])); // still holds a role in the second product
  });
});
