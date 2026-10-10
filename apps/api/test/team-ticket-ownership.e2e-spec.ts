import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChangeTeamLevel } from '../src/products/application/change-team-level.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { TeamOwnsTicketsError } from '../src/products/domain/team.errors.js';
import type { TeamRepository } from '../src/products/domain/team.repository.js';
import { TEAM_REPOSITORY } from '../src/products/products.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { Ticket } from '../src/ticketing/domain/ticket.js';
import { TicketNumber } from '../src/ticketing/domain/ticket-number.js';
import type { TicketRepository } from '../src/ticketing/domain/ticket.repository.js';
import { TICKET_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { helpDeskOf } from './support/help-desk.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const STATUS = '00000000-0000-7000-8000-0000000000c1';

/** ADR-0025 through the real AppModule: the products context asks ticketing, and the answer is the data, not a placeholder. */
describe('a help desk that owns tickets cannot change level (ADR-0025)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let ids: FakeIdGenerator;

  beforeAll(async () => {
    ids = new FakeIdGenerator();
    // In the future of the real clock: MongoDB's TTL monitor (real time) never purges a session, used token or inbox row mid-test.
    testApp = await createTestApp({ clock: new FakeClock(new Date('2036-01-01T00:00:00.000Z')), ids });
    connection = testApp.get<Connection>(MONGO_CONNECTION);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['products', 'teams', 'tickets', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
  });

  const productWithHelpDesk = async (prefix: string) => {
    const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: `Product ${prefix}`, prefix, ownerMembership: false }));
    const teamId = await helpDeskOf(testApp, productId); // seeded by CreateProduct (ADR-0030)
    return { productId, teamId };
  };
  const openTicketOwnedBy = async (productId: string, ownerTeamId: string): Promise<void> => {
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId,
          ownerTeamId,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, tenantId: TEST_TENANT_ID, now: new Date(), correlationId: 'c', causationId: 'c', nextId: () => ids.next() },
      ),
    );
    expectOk(await testApp.get<TicketRepository>(TICKET_REPOSITORY).save(ticket));
  };

  it('lets a help desk without tickets change its level, and refuses one that owns a ticket with TEAM_OWNS_TICKETS', async () => {
    const free = await productWithHelpDesk('FRE');
    const busy = await productWithHelpDesk('BUS');
    await openTicketOwnedBy(busy.productId, busy.teamId);

    expect(expectErr(await testApp.get(ChangeTeamLevel).execute({ actor: adminOf(busy.productId), teamId: busy.teamId, level: 2 }), TeamOwnsTicketsError).code).toBe('TEAM_OWNS_TICKETS');
    expect((await testApp.get<TeamRepository>(TEAM_REPOSITORY).findById(busy.teamId)).unwrap().isHelpDesk()).toBe(true); // it is still level 1
    expectOk(await testApp.get(ChangeTeamLevel).execute({ actor: adminOf(free.productId), teamId: free.teamId, level: 2 }));
  });
});
