import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { ListTicketsByIds } from '../list-tickets-by-ids.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';

const viewer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: CONTACT, tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'VIEWER' }], teamIds: [] };

describe('ListTicketsByIds: the rows of the tickets another context names (ADR-0192 §6)', () => {
  let tickets: InMemoryTicketRepository;
  let list: ListTicketsByIds;
  let sequence = 0;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  const seed = async (productId = PRODUCT): Promise<string> => {
    sequence += 1;
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await tickets.save(ticket));
    return ticket.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    const escalations = { teamsOf: () => Promise.resolve([]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()), ticketIdsEscalatedTo: () => Promise.resolve([]) };
    list = new ListTicketsByIds({
      reader: new InMemoryTicketListReader(tickets),
      filters: new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), escalations, new FakeStatusDirectory(), sla),
      sla,
    });
  });

  it('answers the rows of the list, in the order asked, without the address of the customer', async () => {
    const [first, second] = [await seed(), await seed()];
    const rows = expectOk(await list.execute({ actor: viewer, ticketIds: [second, first] }));
    expect(rows.map((row) => row.id)).toEqual([second, first]);
    expect(rows[0]).toMatchObject({ productId: PRODUCT, contact: { displayName: 'Jane Doe' } });
    expect(JSON.stringify(rows)).not.toContain('jane@');
  });

  it('leaves out a ticket the agent may not see and one that does not exist', async () => {
    const [own, others] = [await seed(), await seed(OTHER_PRODUCT)];
    const rows = expectOk(await list.execute({ actor: viewer, ticketIds: [others, own, CONTACT, 'not-an-id'] }));
    expect(rows.map((row) => row.id)).toEqual([own]);
  });

  it('is for agents', async () => {
    const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: CONTACT, scopes: ['analytics:read'] };
    expectErr(await list.execute({ actor: service, ticketIds: [await seed()] }), TicketListNotAllowedError);
  });
});
