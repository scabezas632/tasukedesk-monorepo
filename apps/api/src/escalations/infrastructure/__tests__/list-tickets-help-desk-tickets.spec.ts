import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ListTickets } from '../../../ticketing/application/list-tickets.js';
import { TicketAccessPolicy } from '../../../ticketing/application/ticket-access.policy.js';
import { TicketListFilters } from '../../../ticketing/application/ticket-list-filters.js';
import { TicketSlaReadout } from '../../../ticketing/application/ticket-sla-readout.js';
import { Ticket } from '../../../ticketing/domain/ticket.js';
import type { TicketSnapshot } from '../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../ticketing/domain/ticket-number.js';
import { ListTicketsHelpDeskTickets } from '../list-tickets-help-desk-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const ada: Extract<ActorRef, { type: 'AGENT' }> = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const noEscalations = { teamsOf: () => Promise.resolve([]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()), ticketIdsEscalatedTo: () => Promise.resolve([]) };

/** The open tickets assigned to an agent, through ticketing's real `ListTickets` (golden rule 6: an open escalation keeps its ticket out of SOLVED, so out of CLOSED too). */
describe('ListTicketsHelpDeskTickets', () => {
  let tickets: InMemoryTicketRepository;
  let helpDesk: ListTicketsHelpDeskTickets;
  let sequence = 0;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  const seed = async (assigneeId: string | null, category: StatusCategory = 'NEW'): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    const snapshot: TicketSnapshot = {
      ...opened.toSnapshot(),
      version: 0,
      createdAt: new Date(T0 + sequence * 1_000),
      assigneeId,
      state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 1 },
    };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    const list = new ListTickets(new InMemoryTicketListReader(tickets), new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), noEscalations, new FakeStatusDirectory(), sla), sla);
    helpDesk = new ListTicketsHelpDeskTickets(list);
  });

  it('answers the tickets assigned to the agent in an open category, and none of another agent, of nobody, or solved or closed', async () => {
    const open = [await seed(ADA, 'NEW'), await seed(ADA, 'OPEN'), await seed(ADA, 'WAITING_CUSTOMER'), await seed(ADA, 'ON_HOLD')];
    await seed(ADA, 'SOLVED');
    await seed(ADA, 'CLOSED');
    await seed(GRACE, 'OPEN');
    await seed(null, 'NEW');
    expect(new Set(await helpDesk.openAssignedTo(ada))).toEqual(new Set(open));
  });

  it('walks every page of them, each ticket once', async () => {
    const mine: string[] = [];
    for (let i = 0; i < 205; i += 1) mine.push(await seed(ADA, i % 2 === 0 ? 'NEW' : 'OPEN'));
    await seed(GRACE);
    const found = await helpDesk.openAssignedTo(ada);
    expect(found).toHaveLength(205);
    expect(new Set(found)).toEqual(new Set(mine));
  });
});
