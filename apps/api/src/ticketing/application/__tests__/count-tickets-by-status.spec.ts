import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { CountTicketsByStatus, STATUS_COUNT_CAP } from '../count-tickets-by-status.js';
import type { CountTicketsByStatusQuery } from '../count-tickets-by-status.js';
import { ListTickets } from '../list-tickets.js';
import type { EscalatedTicketsReader } from '../ports/escalated-tickets.reader.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const ARCHIVED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const supervisor = agent(GRACE, 'SUPERVISOR', []);
const noEscalations: EscalatedTicketsReader = { ticketIdsEscalatedTo: () => Promise.resolve([]) };

/** ADR-0064 §5: the totals of the columns of the board, with the scope and the filters of the list. */
describe('CountTicketsByStatus (ADR-0064 §5: the counts of the board)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let statuses: FakeStatusDirectory;
  let count: CountTicketsByStatus;
  let list: ListTickets;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let sequence = 0;

  const seed = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW,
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
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, ...override };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const inOpen = { state: { type: 'PRODUCT', statusId: OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } as const;
  const run = (actor: ActorRef, query: Omit<CountTicketsByStatusQuery, 'actor' | 'productId'> & { productId?: string } = {}) => count.execute({ actor, productId: PRODUCT, ...query });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW, 'NEW');
    statuses.set(PRODUCT, OPEN, 'OPEN');
    statuses.set(PRODUCT, ARCHIVED, 'OPEN');
    statuses.archive(PRODUCT, ARCHIVED);
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    const filters = new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), noEscalations, statuses, sla);
    count = new CountTicketsByStatus(reader, filters, statuses);
    list = new ListTickets(reader, filters, sla);
  });

  it('counts every status of the product, archived ones included, zero for a status with no ticket', async () => {
    await seed();
    await seed(inOpen);
    await seed(inOpen);
    expect(expectOk(await run(supervisor)).counts).toEqual([
      { statusId: NEW, count: 1, capped: false },
      { statusId: OPEN, count: 2, capped: false },
      { statusId: ARCHIVED, count: 0, capped: false },
    ]);
  });

  it('counts only the statuses asked for, in the order asked, each once and canonical', async () => {
    await seed(inOpen);
    expect(expectOk(await run(supervisor, { statusIds: [OPEN.toUpperCase(), NEW, OPEN] })).counts).toEqual([
      { statusId: OPEN, count: 1, capped: false },
      { statusId: NEW, count: 0, capped: false },
    ]);
  });

  // The rule that matters most: the scope is the list's, in the query. An agent never counts a ticket they could not list.
  // ADR-0063: an agent with a role in the product lists (so counts) the tickets of every team of it; a product without a role stays out.
  it('never counts a ticket the agent could not list: another product\'s are left out, another team\'s of the product counted (ADR-0063)', async () => {
    await seed(inOpen);
    await seed({ ...inOpen, ownerTeamId: OTHER_TEAM });
    await seed({ ...inOpen, productId: OTHER_PRODUCT });
    expect(expectOk(await run(ada, { statusIds: [OPEN] })).counts).toEqual([{ statusId: OPEN, count: 2, capped: false }]);
    expect(expectOk(await run(supervisor, { statusIds: [OPEN] })).counts).toEqual([{ statusId: OPEN, count: 2, capped: false }]);
    for (const actor of [ada, supervisor, agent(ADA, null, [TEAM])]) {
      const counted = expectOk(await run(actor)).counts;
      for (const { statusId, count: n } of counted) expect(n, statusId).toBe(expectOk(await list.execute({ actor, productId: PRODUCT, statusId, limit: 100 })).items.length);
    }
  });

  // ADR-0074 §1: the Home's one exact total, «N tickets of your help desk pending communication without an assignee».
  it('counts the queue nobody has taken in the holder of a sync role, as the list with the same filters shows it', async () => {
    statuses.setEscalationSync(PRODUCT, ARCHIVED, OPEN);
    await seed(inOpen);
    await seed(inOpen);
    await seed({ ...inOpen, assigneeId: ADA });
    await seed();
    const query = { assignees: ['unassigned'], syncRole: 'PENDING_COMMUNICATION' } as const;
    const counted = expectOk(await run(ada, query)).counts;
    expect(counted.reduce((total, row) => total + row.count, 0)).toBe(2);
    expect(counted.find((row) => row.statusId === OPEN)?.count).toBe(2);
    expect(expectOk(await list.execute({ actor: ada, productId: PRODUCT, ...query, limit: 100 })).items).toHaveLength(2);
  });

  it('takes the filters of the list: the personal inbox, the queue nobody has taken, a category', async () => {
    await seed({ ...inOpen, assigneeId: ADA });
    await seed({ ...inOpen, assigneeId: null });
    expect(expectOk(await run(ada, { statusIds: [OPEN], assignees: ['me'] })).counts).toEqual([{ statusId: OPEN, count: 1, capped: false }]);
    expect(expectOk(await run(ada, { statusIds: [OPEN], assignees: ['unassigned'] })).counts).toEqual([{ statusId: OPEN, count: 1, capped: false }]);
    expect(expectOk(await run(ada, { statusIds: [OPEN], statusCategories: ['NEW'] })).counts).toEqual([{ statusId: OPEN, count: 0, capped: false }]);
  });

  // ADR-0078 §5: the board narrowed by the number a ticket had in Zendesk counts only that imported ticket.
  it('narrows the counts by the Zendesk number, and refuses one that is not a number', async () => {
    await seed({ ...inOpen, source: 'EMAIL', importedFrom: 'ZENDESK', externalId: 'zendesk:12345' });
    await seed({ ...inOpen, source: 'EMAIL', importedFrom: 'ZENDESK', externalId: 'zendesk:777' });
    await seed(inOpen);
    expect(expectOk(await run(ada, { statusIds: [OPEN] })).counts).toEqual([{ statusId: OPEN, count: 3, capped: false }]);
    expect(expectOk(await run(ada, { statusIds: [OPEN], zendeskNumber: '12345' })).counts).toEqual([{ statusId: OPEN, count: 1, capped: false }]);
    expect(expectOk(await run(ada, { statusIds: [OPEN], zendeskNumber: '1234' })).counts).toEqual([{ statusId: OPEN, count: 0, capped: false }]);
    expectErr(await run(ada, { statusIds: [OPEN], zendeskNumber: 'abc' }), InvalidTicketQueryError);
  });

  it('stops at the cap of 1000 and says so', async () => {
    const asked = vi.spyOn(reader, 'countByStatus').mockResolvedValue([{ statusId: OPEN, count: STATUS_COUNT_CAP }, { statusId: NEW, count: 999 }]);
    expect(STATUS_COUNT_CAP).toBe(1000);
    expect(expectOk(await run(supervisor, { statusIds: [OPEN, NEW] })).counts).toEqual([
      { statusId: OPEN, count: 1000, capped: true },
      { statusId: NEW, count: 999, capped: false },
    ]);
    expect(asked.mock.calls[0]?.[2]).toBe(STATUS_COUNT_CAP);
  });

  it('answers zeros without reading the store for an agent with no role in any product', async () => {
    await seed(inOpen);
    const asked = vi.spyOn(reader, 'countByStatus');
    expect(expectOk(await run(agent(ADA, null, [TEAM]), { statusIds: [OPEN] })).counts).toEqual([{ statusId: OPEN, count: 0, capped: false }]);
    expect(asked).not.toHaveBeenCalled();
  });

  it('refuses an actor who is not an agent, before reading anything', async () => {
    const asked = vi.spyOn(reader, 'countByStatus');
    expectErr(await count.execute({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT } as ActorRef, productId: PRODUCT }), TicketListNotAllowedError);
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([
    ['a product that is not an id', { productId: 'ibu' }, 'productId'],
    ['a status that is not an id', { statusIds: [OPEN, 'abierto'] }, 'statusIds'],
    ['no status at all', { statusIds: [] }, 'statusIds'],
    ['more than 50 statuses', { statusIds: Array.from({ length: 51 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`) }, 'statusIds'],
    ['an assignee that is neither', { assignees: ['ada'] }, 'assignee'],
  ])('refuses %s, reading nothing', async (_, query, field) => {
    const asked = vi.spyOn(reader, 'countByStatus');
    expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
    expect(asked).not.toHaveBeenCalled();
  });
});
