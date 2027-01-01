import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryOriginTicketReader } from '../../../../test/in-memory/in-memory-origin-ticket.reader.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomFieldFilterNeedsProductError, InvalidTicketQueryError, TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { ListTickets } from '../list-tickets.js';
import { OriginCustomers } from '../origin-customers.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import type { EscalatedTicketsCustomer } from '../ports/escalated-tickets.reader.js';
import type { ListTicketsQuery } from '../list-tickets.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { decodeListCursor, encodeListCursor, encodeTicketCursor } from '../ticket-cursor.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import type { SlaClockSnapshot } from '../../domain/sla-clock.js';
import { NO_SLA_DUE } from '../../domain/ticket-sla.js';
import type { TicketSlaSnapshot } from '../../domain/ticket-sla.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const supervisor = agent(GRACE, 'SUPERVISOR', []);

describe('ListTickets (docs/04 "Consultas": the personal inbox, the queue of a team; ADR-0017: only what the agent may see)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let list: ListTickets;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let sequence = 0;

  const seed = async (override: Partial<TicketSnapshot> & { minutes?: number } = {}): Promise<string> => {
    sequence += 1;
    const { minutes = sequence, ...rest } = override;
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
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, createdAt: new Date(T0 + minutes * 60_000), ...rest };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const run = (actor: ActorRef, query: Omit<ListTicketsQuery, 'actor'> = {}) => list.execute({ actor, ...query });
  let topics: FakeTopicDirectory;
  let statuses: FakeStatusDirectory;

  beforeEach(() => {
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, 'NEW');
    statuses.set(PRODUCT, OPEN_STATUS, 'OPEN');
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    topics = new FakeTopicDirectory();
    escalatedTo = new Map();
    escalations.asked = 0;
    escalations.sizes = [];
    escalations.questions = [];
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    list = new ListTickets(reader, new TicketListFilters(topics, new TicketAccessPolicy(), escalations, statuses, sla), sla);
  });

  /** The teams each ticket's escalations passed through (ADR-0055 §6), as the escalations context would answer. */
  let escalatedTo: Map<string, string[]>;
  const escalations = {
    asked: 0,
    /** How many ticket ids each question carried. */
    sizes: [] as number[],
    teamsOf: (ticketId: string) => Promise.resolve(escalatedTo.get(ticketId) ?? []),
    ticketsEscalatedTo(teamIds: readonly string[], ticketIds: readonly string[]): Promise<ReadonlySet<string>> {
      this.asked += 1;
      this.sizes.push(ticketIds.length);
      return Promise.resolve(new Set(ticketIds.filter((id) => (escalatedTo.get(id) ?? []).some((team) => teamIds.includes(team)))));
    },
    /** B8: what each question by teams carried. */
    questions: [] as Array<{ teamIds: readonly string[]; productIds: readonly string[]; customer: EscalatedTicketsCustomer }>,
    async ticketIdsEscalatedTo(teamIds: readonly string[], productIds: readonly string[], customer: EscalatedTicketsCustomer): Promise<readonly string[]> {
      this.asked += 1;
      this.questions.push({ teamIds, productIds, customer });
      const products = new Set(productIds);
      const escalated = [...escalatedTo].filter(([, teams]) => teams.some((team) => teamIds.includes(team))).map(([id]) => id);
      const inProducts = await Promise.all(escalated.map(async (id) => ((await tickets.findById(id)).map((ticket) => ticket.productId !== null && products.has(ticket.productId)).unwrapOr(false) ? [id] : [])));
      return inProducts.flat();
    },
  };

  describe('what the agent gets', () => {
    it('their tickets newest first, each with the facts of the ticket and the requester without an address', async () => {
      const [older, newer] = [await seed({ minutes: 1 }), await seed({ minutes: 2 })];
      const page = expectOk(await run(ada));
      expect(page.items.map((i) => i.id)).toEqual([newer, older]);
      expect(page.nextCursor).toBeNull();
      expect(page.items[0]).toMatchObject({ productId: PRODUCT, ownerTeamId: TEAM, statusCategory: 'NEW', contact: { contactId: JANE, displayName: 'Jane Doe', companyId: null } });
      expect(JSON.stringify(page)).not.toContain('jane@acme');
    });

    it('the customer an internal request is about, beside its own requester, and nobody on any other ticket (ADR-0147)', async () => {
      const about = await seed({ productId: OTHER_PRODUCT, contact: { displayName: 'Carla Customer', email: 'carla@customer.example.com', companyId: OTHER_TEAM } });
      const request = await seed({ source: 'INTERNAL' });
      const plain = await seed();
      const dependencies = new InMemoryTicketDependencyRepository();
      const opener = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: ada });
      expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: about, originProductId: OTHER_PRODUCT, dependentTicketId: request, dependentProductId: PRODUCT, openedBy: ADA }, opener))));
      const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
      const access = new TicketAccessPolicy();
      const withCustomers = new ListTickets(reader, new TicketListFilters(topics, access, escalations, statuses, sla), sla, new OriginCustomers(new InMemoryOriginTicketReader(tickets, dependencies), access));
      const page = expectOk(await withCustomers.execute({ actor: ada }));
      const rowOf = (id: string) => page.items.find((item) => item.id === id);
      expect(rowOf(request)).toMatchObject({ contact: { displayName: 'Jane Doe' }, originCustomer: { displayName: 'Carla Customer', companyId: OTHER_TEAM, contactId: null } });
      expect(rowOf(plain)).not.toHaveProperty('originCustomer');
      expect(JSON.stringify(page)).not.toContain('carla@customer');
    });

    it('only the tickets they may see: every team of the products where they have a role (ADR-0063; the scope is the one of the policy)', async () => {
      const [mine, theirs, elsewhere] = [await seed(), await seed({ ownerTeamId: OTHER_TEAM }), await seed({ productId: OTHER_PRODUCT })];
      expect(new Set(expectOk(await run(ada)).items.map((i) => i.id))).toEqual(new Set([mine, theirs]));
      expect(new Set(expectOk(await run(supervisor)).items.map((i) => i.id))).toEqual(new Set([mine, theirs]));
      expect(expectOk(await run(agent(ADA, 'AGENT', [TEAM], OTHER_PRODUCT))).items.map((i) => i.id)).toEqual([elsewhere]); // a role in B and the team that owns B's ticket: a role in A grants nothing in B, and this one is in B
    });

    it('nothing at all, and without reading, for an agent with no role in any product', async () => {
      await seed();
      const asked = vi.spyOn(reader, 'page');
      expect(expectOk(await run(agent(ADA, null, [TEAM])))).toEqual({ items: [], nextCursor: null });
      expect(asked).not.toHaveBeenCalled();
    });
  });

  describe('the filters', () => {
    it('hands them to the query as asked: product, owner team, status category, assignee, nobody', async () => {
      const asked = vi.spyOn(reader, 'page');
      await run(supervisor, { productId: PRODUCT.toUpperCase(), ownerTeamIds: [TEAM], statusCategories: ['OPEN'], assignees: [ADA.toUpperCase()] });
      await run(supervisor, { assignees: ['unassigned'] });
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ productId: PRODUCT, ownerTeamIds: [TEAM], statusCategories: ['OPEN'], assignees: [{ agentId: ADA }] });
      expect(asked.mock.calls[1]?.[0]).toMatchObject({ assignees: ['UNASSIGNED'] });
    });

    it('reads "me" as the agent who asks: the personal inbox', async () => {
      const [mine] = [await seed({ assigneeId: ADA }), await seed({ assigneeId: GRACE }), await seed({ assigneeId: null })];
      expect(expectOk(await run(ada, { assignees: ['me'] })).items.map((i) => i.id)).toEqual([mine]);
    });

    it('answers the unassigned queue of a team, and the tickets of a status category', async () => {
      const [free, open] = [await seed({ assigneeId: null }), await seed({ assigneeId: ADA, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 } })];
      expect(expectOk(await run(ada, { assignees: ['unassigned'], ownerTeamIds: [TEAM] })).items.map((i) => i.id)).toEqual([free]);
      expect(expectOk(await run(ada, { statusCategories: ['OPEN'] })).items.map((i) => i.id)).toEqual([open]);
    });

    // Several values of a filter: a ticket with any of them (OR), and every filter given (AND).
    it('takes several values of each filter: any of them within a filter, every filter at once', async () => {
      const open = { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 } as const;
      const [urgentMine, highFree, normalMine, urgentGrace, highOpen] = [
        await seed({ priority: 'URGENT', assigneeId: ADA }),
        await seed({ priority: 'HIGH', assigneeId: null }),
        await seed({ priority: 'NORMAL', assigneeId: ADA }),
        await seed({ priority: 'URGENT', assigneeId: GRACE }),
        await seed({ priority: 'HIGH', assigneeId: ADA, state: open }),
      ];
      const idsOf = async (query: Omit<ListTicketsQuery, 'actor'>) => new Set(expectOk(await run(ada, query)).items.map((i) => i.id));
      expect(await idsOf({ priorities: ['URGENT', 'HIGH'] })).toEqual(new Set([urgentMine, highFree, urgentGrace, highOpen]));
      expect(await idsOf({ assignees: ['me', 'unassigned'] })).toEqual(new Set([urgentMine, highFree, normalMine, highOpen]));
      expect(await idsOf({ assignees: ['unassigned', GRACE] })).toEqual(new Set([highFree, urgentGrace]));
      expect(await idsOf({ priorities: ['URGENT', 'HIGH'], assignees: ['me', 'unassigned'], statusCategories: ['NEW'] })).toEqual(new Set([urgentMine, highFree]));
      expect(await idsOf({ statusCategories: ['NEW', 'OPEN'], ownerTeamIds: [TEAM, OTHER_TEAM] })).toEqual(new Set([urgentMine, highFree, normalMine, urgentGrace, highOpen]));
    });

    // Where the tickets came from (`Ticket.source`): any of the sources asked for.
    it('lists the tickets of any of the sources asked for, with the other filters', async () => {
      const [web, email, api] = [await seed({ source: 'WEB', assigneeId: ADA }), await seed({ source: 'EMAIL', assigneeId: null }), await seed({ source: 'API', assigneeId: ADA })];
      const idsOf = async (query: Omit<ListTicketsQuery, 'actor'>) => new Set(expectOk(await run(ada, query)).items.map((i) => i.id));
      expect(await idsOf({ sources: ['EMAIL'] })).toEqual(new Set([email]));
      expect(await idsOf({ sources: ['WEB', 'API'] })).toEqual(new Set([web, api]));
      expect(await idsOf({ sources: ['WEB', 'EMAIL'], assignees: ['me'] })).toEqual(new Set([web]));
    });

    it('hands the query each value once, in canonical form, "me" read as the agent who asks', async () => {
      const asked = vi.spyOn(reader, 'page');
      await run(ada, { ownerTeamIds: [TEAM, TEAM.toUpperCase()], assignees: ['me', ADA.toUpperCase(), 'unassigned', 'unassigned'], priorities: ['HIGH', 'HIGH'], statusCategories: ['NEW', 'NEW'] });
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ ownerTeamIds: [TEAM], assignees: [{ agentId: ADA }, 'UNASSIGNED'], priorities: ['HIGH'], statusCategories: ['NEW'] });
    });

    it.each([
      ['an owner team that is not an id, among several', { ownerTeamIds: [TEAM, 'help-desk'] }, 'ownerTeamId'],
      ['a status category outside the six, among several', { statusCategories: ['OPEN', 'DISCARDED'] }, 'statusCategory'],
      ['an assignee that is neither, among several', { assignees: ['me', 'ada'] }, 'assignee'],
      ['a priority outside the four, among several', { priorities: ['HIGH', 'CRITICAL'] }, 'priority'],
      ['a source that is not an intake source, among several', { sources: ['WEB', 'SLACK'] }, 'source'],
      ['an empty list of sources', { sources: [] }, 'source'],
      ['a topic that is not an id, among several', { topicIds: [OTHER_TEAM, 'billing'] }, 'topicId'],
      ['an empty list of a filter', { priorities: [] }, 'priority'],
      ['more than 20 values of a filter', { topicIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`) }, 'topicId'],
    ])('refuses %s, reading nothing', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
    });

    it.each([
      ['a product that is not an id', { productId: 'ibu' }, 'productId'],
      ['an owner team that is not an id', { ownerTeamIds: ['help-desk'] }, 'ownerTeamId'],
      ['a status category outside the six', { statusCategories: ['DISCARDED'] }, 'statusCategory'],
      ['a status category in lower case', { statusCategories: ['open'] }, 'statusCategory'],
      ['an assignee that is neither an id, "me" nor "unassigned"', { assignees: ['ada'] }, 'assignee'],
    ])('refuses %s, reading nothing', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0064 §5: a column of the board is the list filtered by one status. With a category too, the status must be of that category in the product, or the query is refused.
  describe('the filter by status (a column of the board)', () => {
    it('hands the status to the query, canonical, and answers the tickets in it with the version of their workflow', async () => {
      const [, open] = [await seed(), await seed({ state: { type: 'PRODUCT', statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 4 } })];
      const asked = vi.spyOn(reader, 'page');
      const page = expectOk(await run(ada, { statusId: OPEN_STATUS.toUpperCase() }));
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ statusId: OPEN_STATUS });
      expect(page.items.map((i) => i.id)).toEqual([open]);
      expect(page.items[0]?.workflowVersion).toBe(4);
    });

    it('takes a status with the category it belongs to in the product', async () => {
      const open = await seed({ state: { type: 'PRODUCT', statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 1 } });
      expect(expectOk(await run(ada, { productId: PRODUCT, statusCategories: ['OPEN'], statusId: OPEN_STATUS })).items.map((i) => i.id)).toEqual([open]);
    });

    it.each([
      ['a status that is not an id', { statusId: 'nuevo' }],
      ['a status of another category than the one asked for', { productId: PRODUCT, statusCategories: ['SOLVED'], statusId: OPEN_STATUS }],
      ['a status the product does not have', { productId: PRODUCT, statusCategories: ['OPEN'], statusId: '00000000-0000-7000-8000-0000000000cf' }],
      ['a status of another product', { productId: OTHER_PRODUCT, statusCategories: ['OPEN'], statusId: OPEN_STATUS }],
      ['a status and a category without the product that would say whether they match', { statusCategories: ['OPEN'], statusId: OPEN_STATUS }],
    ])('refuses %s as an invalid statusId, reading nothing', async (_, query) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe('statusId');
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0074 §1: «Pendientes de comunicar» is a sync role (golden rule 5: never a status name); each product has its own holder of it.
  describe('the filter by sync role', () => {
    const PENDING = '00000000-0000-7000-8000-0000000000d1';
    const OTHER_PENDING = '00000000-0000-7000-8000-0000000000d2';
    const REVIEW = '00000000-0000-7000-8000-0000000000d3';
    const pendingIn = (statusId: string) => ({ state: { type: 'PRODUCT', statusId, statusCategory: 'OPEN', workflowVersion: 1 } }) as const;
    const both = { ...supervisor, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' as const }, { productId: OTHER_PRODUCT, role: 'SUPERVISOR' as const }] };

    it('lists the tickets in the holder of the role of each product the agent reads, and only those', async () => {
      statuses.setEscalationSync(PRODUCT, REVIEW, PENDING);
      statuses.setEscalationSync(OTHER_PRODUCT, '00000000-0000-7000-8000-0000000000d4', OTHER_PENDING);
      const [, pending, otherPending] = [await seed(), await seed(pendingIn(PENDING)), await seed({ productId: OTHER_PRODUCT, ...pendingIn(OTHER_PENDING) })];
      await seed(pendingIn(REVIEW));
      expect(new Set(expectOk(await run(both, { syncRole: 'PENDING_COMMUNICATION' })).items.map((i) => i.id))).toEqual(new Set([pending, otherPending]));
      expect(expectOk(await run(both, { syncRole: 'PENDING_COMMUNICATION', productId: PRODUCT })).items.map((i) => i.id)).toEqual([pending]);
      expect(expectOk(await run(supervisor, { syncRole: 'PENDING_COMMUNICATION' })).items.map((i) => i.id)).toEqual([pending]); // never wider than the scope
    });

    // ADR-0125 §4: «Información solicitada», another team asked the help desk something.
    it('lists the tickets in the holder of the INFORMATION_REQUESTED role', async () => {
      const ASKED = '00000000-0000-7000-8000-0000000000d5';
      statuses.setEscalationSync(PRODUCT, REVIEW, PENDING);
      statuses.setInformationRequested(PRODUCT, ASKED);
      const asked = await seed(pendingIn(ASKED));
      await seed(pendingIn(PENDING));
      expect(expectOk(await run(supervisor, { syncRole: 'INFORMATION_REQUESTED' })).items.map((i) => i.id)).toEqual([asked]);
    });

    it('lists nothing for a product with no holder of the role', async () => {
      await seed(pendingIn(PENDING));
      expect(expectOk(await run(supervisor, { syncRole: 'PENDING_COMMUNICATION' })).items).toEqual([]);
    });

    it('asks the store for no status at all when the agent has no product with a holder of the role', async () => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectOk(await run(ada, { syncRole: 'REOPEN' })).items).toEqual([]);
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ statusIds: [] });
    });
  });

  describe('the pages', () => {
    it('are 25 tickets by default, each answering where the next begins, until the last answers none', async () => {
      for (let i = 0; i < 27; i += 1) await seed({ minutes: i });
      const first = expectOk(await run(ada));
      expect(first.items).toHaveLength(25);
      expect(first.nextCursor).not.toBeNull();
      const second = expectOk(await run(ada, { cursor: first.nextCursor as string }));
      expect(second.items).toHaveLength(2);
      expect(second.nextCursor).toBeNull();
      expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(27); // every ticket once
    });

    it('end exactly at the end: a full last page does not promise a next one', async () => {
      for (let i = 0; i < 4; i += 1) await seed({ minutes: i });
      expect(expectOk(await run(ada, { limit: 4 })).nextCursor).toBeNull();
      expect(expectOk(await run(ada, { limit: 3 })).nextCursor).not.toBeNull();
    });

    it('name where they end by the last ticket they show: the instant it was created and its id', async () => {
      for (let i = 0; i < 3; i += 1) await seed({ minutes: i });
      const page = expectOk(await run(ada, { limit: 2 }));
      const last = page.items[1]!;
      expect(decodeListCursor(page.nextCursor as string).unwrap()).toEqual({ sort: 'newest', createdAt: last.createdAt, id: last.id });
    });

    it('ask the store for one ticket more than they show, to know whether there is a next page: never everything', async () => {
      const asked = vi.spyOn(reader, 'page');
      await run(ada, { limit: 10 });
      expect(asked.mock.calls[0]?.[0].limit).toBe(11);
    });

    it.each([[1], [25], [100]])('take a limit of %i', async (limit) => {
      expectOk(await run(ada, { limit }));
    });

    it.each([[0], [-1], [101], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY]])('refuse a limit of %s: a page is between 1 and 100 tickets', async (limit) => {
      expect(expectErr(await run(ada, { limit }), InvalidTicketQueryError).field).toBe('limit');
    });

    it.each([['not a cursor'], ['***'], ['']])('refuse the cursor %j', async (cursor) => {
      expect(expectErr(await run(ada, { cursor }), InvalidTicketQueryError).field).toBe('cursor');
    });

    // The cursor is not signed: an agent can write one. It only says where to start; what they may see is the query's.
    it('do not let a cursor of one\'s own widen what the agent sees', async () => {
      await seed({ productId: OTHER_PRODUCT });
      const mine = await seed();
      const farFuture = encodeTicketCursor({ createdAt: new Date(T0 + 365 * 86_400_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff' });
      expect(expectOk(await run(ada, { cursor: farFuture })).items.map((i) => i.id)).toEqual([mine]);
    });
  });

  // A5: the inbox at scale. Each sort is its own keyset with its own cursor; the filters only take tickets away; discarded tickets are listed only when asked for.
  describe('the sorts', () => {
    const everyone = supervisor;
    const seedPriorities = async (): Promise<{ lowOld: string; urgentOld: string; urgentNew: string; highMid: string; normal: string }> => ({
      lowOld: await seed({ minutes: 1, priority: 'LOW' }),
      urgentOld: await seed({ minutes: 2, priority: 'URGENT' }),
      highMid: await seed({ minutes: 3, priority: 'HIGH' }),
      normal: await seed({ minutes: 4, priority: 'NORMAL' }),
      urgentNew: await seed({ minutes: 5, priority: 'URGENT' }),
    });
    const idsOf = async (query: Omit<ListTicketsQuery, 'actor'>): Promise<string[]> => expectOk(await run(everyone, query)).items.map((i) => i.id);
    /** Reads the whole list a page at a time, following the cursor of each page, and answers the ids in the order they came. */
    const walk = async (query: Omit<ListTicketsQuery, 'actor'>): Promise<string[]> => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pages = 0; pages < 20; pages += 1) {
        const page = expectOk(await run(everyone, { ...query, limit: 2, ...(cursor === undefined ? {} : { cursor }) }));
        seen.push(...page.items.map((i) => i.id));
        if (page.nextCursor === null) return seen;
        cursor = page.nextCursor;
      }
      throw new Error('the list never ends');
    };

    it('is newest first by default and when asked, oldest first for `oldest`', async () => {
      const [a, b, c] = [await seed({ minutes: 1 }), await seed({ minutes: 2 }), await seed({ minutes: 3 })];
      expect(await idsOf({})).toEqual([c, b, a]);
      expect(await idsOf({ sort: 'newest' })).toEqual([c, b, a]);
      expect(await idsOf({ sort: 'oldest' })).toEqual([a, b, c]);
    });

    it('puts URGENT first and LOW last by `priority`, the newest first within each priority', async () => {
      const t = await seedPriorities();
      expect(await idsOf({ sort: 'priority' })).toEqual([t.urgentNew, t.urgentOld, t.highMid, t.normal, t.lowOld]);
    });

    // The inbox of the panel opens by triage: by priority and, within each, the ticket that has waited longest (the oldest last activity) first.
    it('puts the ticket that has waited longest first within each priority by `triage`, and a message sends a ticket behind the others', async () => {
      const [urgentRecent, urgentWaiting, normalOld, normalNew] = [
        await seed({ minutes: 1, priority: 'URGENT', lastMessageAt: new Date(T0 + 80 * 60_000) }),
        await seed({ minutes: 9, priority: 'URGENT', lastMessageAt: new Date(T0 + 10 * 60_000) }),
        await seed({ minutes: 2, priority: 'NORMAL', lastMessageAt: new Date(T0 + 20 * 60_000) }),
        await seed({ minutes: 3, priority: 'NORMAL', lastMessageAt: new Date(T0 + 60 * 60_000) }),
      ];
      expect(await idsOf({ sort: 'triage' })).toEqual([urgentWaiting, urgentRecent, normalOld, normalNew]);
      expect(await idsOf({})).toEqual([urgentWaiting, normalNew, normalOld, urgentRecent]); // the default stays what it was: newest first
    });

    it('names where a triage page ends by the instant of the last activity, the rank, the nearest due instant and the id', async () => {
      const first = await seed({ minutes: 1, priority: 'HIGH', lastMessageAt: new Date(T0 + 7 * 60_000) });
      await seed({ minutes: 2, priority: 'LOW' });
      const page = expectOk(await run(everyone, { sort: 'triage', limit: 1 }));
      expect(page.items.map((i) => i.id)).toEqual([first]);
      expect(decodeListCursor(page.nextCursor as string).unwrap()).toEqual({ sort: 'triage', createdAt: new Date(T0 + 7 * 60_000), id: first, priorityRank: 1, slaDueKey: NO_SLA_DUE });
    });

    it.each(['newest', 'oldest', 'priority', 'triage'] as const)('walks the whole list in the order of %s, a page at a time, every ticket once', async (sort) => {
      await seedPriorities();
      await seed({ minutes: 3, priority: 'URGENT' }); // the same instant as another ticket: the id breaks the tie
      const all = await idsOf({ sort, limit: 100 });
      expect(await walk({ sort })).toEqual(all);
      expect(new Set(all).size).toBe(6);
    });

    it('names where a page ends by the sort it was asked in', async () => {
      await seedPriorities();
      const first = expectOk(await run(everyone, { sort: 'priority', limit: 1 }));
      expect(decodeListCursor(first.nextCursor as string).unwrap()).toMatchObject({ sort: 'priority', id: first.items[0]?.id, priorityRank: 0 });
      expect(decodeListCursor(expectOk(await run(everyone, { sort: 'oldest', limit: 1 })).nextCursor as string).unwrap()).toMatchObject({ sort: 'oldest' });
    });

    it.each([
      ['newest', 'oldest'],
      ['oldest', 'priority'],
      ['priority', 'newest'],
      ['triage', 'priority'],
      ['priority', 'triage'],
      ['newest', 'triage'],
    ] as const)('refuses a cursor of %s under %s, reading nothing', async (made, asked) => {
      await seedPriorities();
      const cursor = expectOk(await run(everyone, { sort: made, limit: 1 })).nextCursor as string;
      const read = vi.spyOn(reader, 'page');
      expect(expectErr(await run(everyone, { sort: asked, cursor }), InvalidTicketQueryError).field).toBe('cursor');
      expect(read).not.toHaveBeenCalled();
    });

    it('reads the cursor of the plain list as one of `newest`, and refuses it under another sort', async () => {
      await seed();
      const plain = encodeTicketCursor({ createdAt: new Date(T0 + 3_600_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff' });
      expectOk(await run(everyone, { cursor: plain }));
      expect(expectErr(await run(everyone, { sort: 'oldest', cursor: plain }), InvalidTicketQueryError).field).toBe('cursor');
    });

    it('does not let a cursor of one\'s own widen what the agent sees, under any sort', async () => {
      await seed({ productId: OTHER_PRODUCT, priority: 'URGENT' });
      const mine = await seed({ priority: 'LOW' });
      const own = { createdAt: new Date(T0 + 365 * 86_400_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff' };
      expect(expectOk(await run(ada, { sort: 'oldest', cursor: encodeListCursor({ sort: 'oldest', ...own }) })).items).toEqual([]);
      expect(expectOk(await run(ada, { sort: 'priority', cursor: encodeListCursor({ sort: 'priority', priorityRank: 0, ...own }) })).items.map((i) => i.id)).toEqual([mine]);
    });

    it('refuses a sort that is not one, reading nothing', async () => {
      const read = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, { sort: 'sla' }), InvalidTicketQueryError).field).toBe('sort');
      expect(read).not.toHaveBeenCalled();
    });
  });

  // ADR-0128 §4: ISO 8601 instants, half-open, either end alone; the end before or at the start is refused.
  describe('the date ranges', () => {
    const iso = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();

    it('lists the tickets created within the range, the end excluded, either end alone', async () => {
      const [first, second, third] = [await seed({ minutes: 10 }), await seed({ minutes: 20 }), await seed({ minutes: 30 })];
      const idsOf = async (query: Omit<ListTicketsQuery, 'actor'>) => new Set(expectOk(await run(ada, query)).items.map((i) => i.id));
      expect(await idsOf({ createdFrom: iso(10), createdTo: iso(30) })).toEqual(new Set([first, second]));
      expect(await idsOf({ createdFrom: '2026-06-01T12:20:00-00:00' })).toEqual(new Set([second, third])); // any offset names the instant
      expect(await idsOf({ createdTo: iso(20) })).toEqual(new Set([first]));
      expect(await idsOf({ solvedFrom: iso(0) })).toEqual(new Set()); // none of them is solved
    });

    it.each([
      [{ createdFrom: '2026-06-01' }, 'createdFrom'], // a date is not an instant: which midnight would it be?
      [{ createdTo: 'yesterday' }, 'createdTo'],
      [{ solvedFrom: '2026-13-01T00:00:00Z' }, 'solvedFrom'],
      [{ solvedTo: '2026-06-01T12:00:00' }, 'solvedTo'], // no offset: not an instant
      [{ createdFrom: iso(10), createdTo: iso(10) }, 'createdTo'],
      [{ solvedFrom: iso(20), solvedTo: iso(10) }, 'solvedTo'],
    ] as const)('refuses %o naming %s, reading nothing', async (query, field) => {
      const read = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(read).not.toHaveBeenCalled();
    });
  });

  describe('the new filters', () => {
    const TOPIC = '00000000-0000-7000-8000-0000000000f1';
    const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000f2';

    it('hands them to the query as asked: the exact number, the priority, the topic', async () => {
      const asked = vi.spyOn(reader, 'page');
      await run(supervisor, { number: 'IBU-1042', priorities: ['URGENT'], topicIds: [TOPIC.toUpperCase()] });
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ number: 'IBU-1042', priorities: ['URGENT'], topicIds: [TOPIC], sort: 'newest' });
      expect(topics.asked).toEqual([]); // only that topic: the tree is not asked
    });

    it('finds the ticket of an exact number only if the agent may see it', async () => {
      const [mine, theirs] = [await seed(), await seed({ productId: OTHER_PRODUCT })]; // IBU-1 and IBU-2
      const numberOf = (id: string): string => tickets.snapshots().find((s) => s.id === id)?.number as string;
      expect(expectOk(await run(ada, { number: numberOf(mine) })).items.map((i) => i.id)).toEqual([mine]);
      expect(expectOk(await run(ada, { number: numberOf(theirs) })).items).toEqual([]); // not theirs to see: the same answer as a number that does not exist
      expect(expectOk(await run(agent(ADA, 'AGENT', [], OTHER_PRODUCT), { number: numberOf(theirs) })).items.map((i) => i.id)).toEqual([theirs]);
      expect(expectOk(await run(supervisor, { number: 'IBU-999' })).items).toEqual([]);
    });

    // ADR-0078 §5: the number a ticket had in Zendesk finds the imported ticket by its namespaced key, within the scope, and its row tells where it came from.
    it('finds an imported ticket by its Zendesk number only if the agent may see it', async () => {
      const asImport = { source: 'EMAIL' as const, importedFrom: 'ZENDESK' as const };
      const [mine, theirs] = [await seed({ ...asImport, externalId: 'zendesk:12345' }), await seed({ ...asImport, productId: OTHER_PRODUCT, externalId: 'zendesk:777' })];
      const asked = vi.spyOn(reader, 'page');
      const found = expectOk(await run(ada, { zendeskNumber: '12345' })).items;
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ imported: { from: 'ZENDESK', externalId: 'zendesk:12345' } });
      expect(found.map((i) => i.id)).toEqual([mine]);
      expect(found[0]).toMatchObject({ importedFrom: 'ZENDESK', externalNumber: '12345' });
      expect(expectOk(await run(ada, { zendeskNumber: '777' })).items).toEqual([]); // not theirs to see
      expect(expectOk(await run(agent(ADA, 'AGENT', [], OTHER_PRODUCT), { zendeskNumber: '777' })).items.map((i) => i.id)).toEqual([theirs]);
    });

    it('narrows by priority and by topic', async () => {
      const [urgent, topical] = [await seed({ priority: 'URGENT' }), await seed({ topicId: TOPIC })];
      await seed({ topicId: OTHER_TOPIC });
      expect(expectOk(await run(ada, { priorities: ['URGENT'] })).items.map((i) => i.id)).toEqual([urgent]);
      expect(expectOk(await run(ada, { topicIds: [TOPIC] })).items.map((i) => i.id)).toEqual([topical]);
    });

    // ADR-0042: `topicScope=subtree` adds the subtopics; without it the filter keeps its meaning (only that topic).
    describe('the topic with its subtopics (topicScope=subtree)', () => {
      const CHILD = '00000000-0000-7000-8000-0000000000f3';
      const GRANDCHILD = '00000000-0000-7000-8000-0000000000f4';

      it('lists the tickets of the topic and of every topic under it, and only the topic without the scope', async () => {
        topics.subtrees.set(TOPIC, [TOPIC, CHILD, GRANDCHILD]);
        const [root, child, grandchild] = [await seed({ topicId: TOPIC }), await seed({ topicId: CHILD }), await seed({ topicId: GRANDCHILD })];
        await seed({ topicId: OTHER_TOPIC });
        await seed();
        expect(new Set(expectOk(await run(ada, { topicIds: [TOPIC], topicScope: 'subtree' })).items.map((i) => i.id))).toEqual(new Set([root, child, grandchild]));
        expect(expectOk(await run(ada, { topicIds: [TOPIC] })).items.map((i) => i.id)).toEqual([root]);
        expect(expectOk(await run(ada, { topicIds: [TOPIC], topicScope: 'topic' })).items.map((i) => i.id)).toEqual([root]);
      });

      it('asks the tree for the canonical id and hands the whole subtree to the query', async () => {
        topics.subtrees.set(TOPIC, [TOPIC, CHILD]);
        const asked = vi.spyOn(reader, 'page');
        await run(ada, { topicIds: [TOPIC.toUpperCase()], topicScope: 'subtree' });
        expect(topics.asked).toEqual([TOPIC]);
        expect(asked.mock.calls[0]?.[0]).toMatchObject({ topicIds: [TOPIC, CHILD] });
      });

      it('takes the subtree of each topic asked for, once each, and hands the union to the query', async () => {
        topics.subtrees.set(TOPIC, [TOPIC, CHILD]);
        topics.subtrees.set(OTHER_TOPIC, [OTHER_TOPIC, GRANDCHILD, CHILD]);
        const asked = vi.spyOn(reader, 'page');
        await run(ada, { topicIds: [TOPIC, OTHER_TOPIC], topicScope: 'subtree' });
        expect(topics.asked).toEqual([TOPIC, OTHER_TOPIC]);
        expect(asked.mock.calls[0]?.[0]).toMatchObject({ topicIds: [TOPIC, CHILD, OTHER_TOPIC, GRANDCHILD] });
      });

      it('filters by the topic alone when the tree does not know it (an unknown topic has no subtopics)', async () => {
        const asked = vi.spyOn(reader, 'page');
        await run(ada, { topicIds: [TOPIC], topicScope: 'subtree' });
        expect(asked.mock.calls[0]?.[0]).toMatchObject({ topicIds: [TOPIC] });
      });
    });

    it.each([
      ['a number that is not a ticket number', { number: '1042' }, 'number'],
      ['a number in lower case', { number: 'ibu-1042' }, 'number'],
      ['a Zendesk number that is not a number', { zendeskNumber: 'IBU-1042' }, 'zendeskNumber'],
      ['a Zendesk number with its key prefix', { zendeskNumber: 'zendesk:12345' }, 'zendeskNumber'],
      ['a priority outside the four', { priorities: ['CRITICAL'] }, 'priority'],
      ['a topic that is not an id', { topicIds: ['billing'] }, 'topicId'],
      ['a topic scope without a topic', { topicScope: 'subtree' }, 'topicScope'],
      ['a topic scope that is not one', { topicIds: [TOPIC], topicScope: 'children' }, 'topicScope'],
    ])('refuses %s, reading nothing', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0091 §4: the tags of the ticket and of its company, with the semantics of the other filters of several values.
  describe('the tag filters', () => {
    const CHURN = '00000000-0000-7000-8000-0000000000a1';
    const MIGRATION = '00000000-0000-7000-8000-0000000000a2';

    it('hands them to the query each value once, in canonical form, and the rows carry both kinds of tags', async () => {
      const asked = vi.spyOn(reader, 'page');
      const tagged = await seed({ tagIds: [CHURN] });
      const page = expectOk(await run(supervisor, { tagIds: [CHURN.toUpperCase(), CHURN], companyTagIds: [MIGRATION, CHURN] }));
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ tagIds: [CHURN], companyTagIds: [MIGRATION, CHURN] });
      expect(page.items).toEqual([]); // the company of the ticket has none of them
      expect(expectOk(await run(supervisor, { tagIds: [CHURN] })).items.map((item) => [item.id, item.tagIds, item.companyTagIds])).toEqual([[tagged, [CHURN], []]]);
    });

    it.each([
      ['a ticket tag that is not an id, among several', { tagIds: [CHURN, 'churn'] }, 'tagId'],
      ['an empty list of ticket tags', { tagIds: [] }, 'tagId'],
      ['a company tag that is not an id', { companyTagIds: ['churn'] }, 'companyTagId'],
      ['more than 20 company tags', { companyTagIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`) }, 'companyTagId'],
    ])('refuses %s, reading nothing', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0173 §5: which tickets a bulletin of Shirase has, for whoever sees them.
  describe('the filter by bulletin', () => {
    const INCIDENT = '00000000-0000-7000-8000-00000000b001';

    it('lists the tickets of a bulletin in any spelling of its id, and with `none` the ones that have none', async () => {
      const linked = await seed({ bulletinId: INCIDENT });
      const free = await seed({});
      expect(expectOk(await run(supervisor, { bulletinId: INCIDENT.toUpperCase() })).items.map((item) => item.id)).toEqual([linked]);
      expect(expectOk(await run(supervisor, { bulletinId: 'none' })).items.map((item) => item.id)).toEqual([free]);
    });

    it('refuses a value that is neither, reading nothing', async () => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(supervisor, { bulletinId: 'the outage' }), InvalidTicketQueryError).field).toBe('bulletinId');
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0118 §10, Q9: a filter by custom field value within one product, and the values of the columns the inbox shows.
  describe('the custom field filters and columns', () => {
    const PLATFORM = '00000000-0000-7000-8000-00000000f001';
    const SEATS = '00000000-0000-7000-8000-00000000f002';
    const NOTES = '00000000-0000-7000-8000-00000000f003';
    let catalogs: FakeCustomFieldFormDirectory;
    const value = (fieldId: string, key: string, type: 'SELECT' | 'NUMBER' | 'TEXT', data: string | number, label?: string) => ({ fieldId, key, type, fill: 'MANUAL' as const, value: data, ...(label === undefined ? {} : { label }) });

    beforeEach(() => {
      catalogs = new FakeCustomFieldFormDirectory();
      catalogs.define(PRODUCT, [
        aCustomField({ id: PLATFORM, key: 'platform', type: 'SELECT', options: [{ value: 'ios', label: 'iOS' }, { value: 'web', label: 'Web' }] }),
        aCustomField({ id: SEATS, key: 'seats', type: 'NUMBER' }),
        aCustomField({ id: NOTES, key: 'notes', type: 'TEXT' }),
      ]);
      const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
      list = new ListTickets(reader, new TicketListFilters(topics, new TicketAccessPolicy(), escalations, statuses, sla, catalogs), sla);
    });

    it('lists the tickets whose values match every clause, checked against the product catalog', async () => {
      const ios = await seed({ customFields: [value(PLATFORM, 'platform', 'SELECT', 'ios', 'iOS'), value(SEATS, 'seats', 'NUMBER', 12)] });
      await seed({ customFields: [value(PLATFORM, 'platform', 'SELECT', 'web', 'Web'), value(SEATS, 'seats', 'NUMBER', 12)] });
      await seed({ customFields: [value(PLATFORM, 'platform', 'SELECT', 'ios', 'iOS'), value(SEATS, 'seats', 'NUMBER', 50)] });
      await seed();
      const asked = vi.spyOn(reader, 'page');
      const page = expectOk(await run(supervisor, { productId: PRODUCT, customFields: [`${PLATFORM}:is:ios`, `${SEATS}:gte:10`, `${SEATS}:lte:20`] }));
      expect(page.items.map((item) => item.id)).toEqual([ios]);
      expect(asked.mock.calls[0]?.[0].customFields).toEqual([
        { fieldId: PLATFORM, match: 'EQUALS', value: 'ios' },
        { fieldId: SEATS, match: 'RANGE', gte: 10, lte: 20 },
      ]);
    });

    it('refuses a filter by a product field without a product, reading nothing', async () => {
      const asked = vi.spyOn(reader, 'page');
      expectErr(await run(supervisor, { customFields: [`${PLATFORM}:is:ios`] }), CustomFieldFilterNeedsProductError);
      expect(asked).not.toHaveBeenCalled();
    });

    // ADR-0120 §8: an organization field has the same id in every product that adopted it, so its filter needs no product; it narrows what the agent already sees.
    describe('by an organization field, without a product', () => {
      const PLAN = '00000000-0000-7000-8000-00000000f0a1';
      const LEGACY = '00000000-0000-7000-8000-00000000f0a2';
      const THIRD_PRODUCT = '00000000-0000-7000-8000-0000000000cc';
      const plan = (data: string, label: string) => value(PLAN, 'plan', 'SELECT', data, label);
      const options = [{ value: 'gold', label: 'Gold' }, { value: 'free', label: 'Free' }];
      const both = { ...supervisor, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' as const }, { productId: OTHER_PRODUCT, role: 'AGENT' as const }] };

      beforeEach(() => {
        catalogs.defineOrganization([
          aCustomField({ id: PLAN, key: 'plan', type: 'SELECT', options }),
          aCustomField({ id: LEGACY, key: 'legacy', type: 'SELECT', options, archived: true }),
        ]);
      });

      it('lists the tickets of every product the agent sees whose value matches, checked against the organization catalog', async () => {
        const here = await seed({ customFields: [plan('gold', 'Gold')] });
        const there = await seed({ productId: OTHER_PRODUCT, customFields: [plan('gold', 'Gold')] });
        await seed({ productId: OTHER_PRODUCT, customFields: [plan('free', 'Free')] });
        await seed();
        const asked = vi.spyOn(reader, 'page');
        const page = expectOk(await run(both, { customFields: [`${PLAN}:is:gold`] }));
        expect(new Set(page.items.map((item) => item.id))).toEqual(new Set([here, there]));
        expect(asked.mock.calls[0]?.[0].customFields).toEqual([{ fieldId: PLAN, match: 'EQUALS', value: 'gold' }]);
        expect(asked.mock.calls[0]?.[0]).not.toHaveProperty('productId');
      });

      it('never widens what the agent sees: a product where they hold no role keeps its tickets out', async () => {
        const mine = await seed({ customFields: [plan('gold', 'Gold')] });
        await seed({ productId: THIRD_PRODUCT, customFields: [plan('gold', 'Gold')] });
        expect(expectOk(await run(supervisor, { customFields: [`${PLAN}:is:gold`] })).items.map((item) => item.id)).toEqual([mine]);
      });

      it('still filters by a field the organization archived: its values stay on the tickets', async () => {
        const kept = await seed({ customFields: [value(LEGACY, 'legacy', 'SELECT', 'free', 'Free')] });
        expect(expectOk(await run(supervisor, { customFields: [`${LEGACY}:is:free`] })).items.map((item) => item.id)).toEqual([kept]);
      });

      it('refuses a product field among the clauses as needing a product, reading nothing', async () => {
        const asked = vi.spyOn(reader, 'page');
        expectErr(await run(both, { customFields: [`${PLAN}:is:gold`, `${PLATFORM}:is:ios`] }), CustomFieldFilterNeedsProductError);
        expect(asked).not.toHaveBeenCalled();
      });

      it('refuses an operator its type does not take as an invalid query naming customField', async () => {
        expect(expectErr(await run(both, { customFields: [`${PLAN}:gte:1`] }), InvalidTicketQueryError).field).toBe('customField');
      });

      it('with a product, checks the clauses against that product catalog alone, as before', async () => {
        expect(expectErr(await run(both, { productId: PRODUCT, customFields: [`${PLAN}:is:gold`] }), InvalidTicketQueryError).field).toBe('customField');
        expect(catalogs.organizationReads).toBe(0);
      });
    });

    it.each([
      ['a TEXT field', [`${NOTES}:is:hello`]],
      ['an operator its type does not take', [`${PLATFORM}:gte:a`]],
      ['a field of another product', [`${'00000000-0000-7000-8000-00000000f0ff'}:is:ios`]],
      ['a clause that is not `<fieldId>:<op>:<value>`', ['platform=ios']],
      ['an empty list', []],
      ['more than 20 clauses', Array.from({ length: 21 }, (_, i) => `${SEATS}:gte:${i}`)],
    ])('refuses %s as an invalid query naming customField, reading nothing', async (_, customFields) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(supervisor, { productId: PRODUCT, customFields }), InvalidTicketQueryError).field).toBe('customField');
      expect(asked).not.toHaveBeenCalled();
    });

    it('carries only the values of the columns asked for, and none when no column is asked', async () => {
      await seed({ customFields: [value(PLATFORM, 'platform', 'SELECT', 'ios', 'iOS'), value(NOTES, 'notes', 'TEXT', 'Call after 5')] });
      const [row] = expectOk(await run(supervisor, { customFieldColumns: [PLATFORM.toUpperCase(), SEATS] })).items;
      expect(row?.customFields).toEqual([value(PLATFORM, 'platform', 'SELECT', 'ios', 'iOS')]);
      expect(expectOk(await run(supervisor)).items[0]).not.toHaveProperty('customFields');
      expect(expectErr(await run(supervisor, { customFieldColumns: ['platform'] }), InvalidTicketQueryError).field).toBe('customFieldColumn');
    });
  });

  // ADR-0032 (updated): the history of a customer and of a company are the same list with one more filter each; the scope still decides what an agent sees.
  describe('the history filters: by company and by customer', () => {
    const COMPANY = '00000000-0000-7000-8000-0000000000d1';
    const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000d2';
    const JOHN = '00000000-0000-7000-8000-0000000000ca';
    const ofCompany = (companyId: string | null) => ({ contact: { companyId, displayName: 'Jane Doe', email: 'jane@acme.example.com' } });

    it('hands them to the query as asked, in their canonical spelling', async () => {
      const asked = vi.spyOn(reader, 'page');
      await run(supervisor, { companyId: COMPANY.toUpperCase(), contactId: JOHN.toUpperCase() });
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ companyId: COMPANY, contactId: JOHN });
    });

    it('narrows to the tickets of a company, and of a customer', async () => {
      const [acme1, acme2] = [await seed(ofCompany(COMPANY)), await seed({ ...ofCompany(COMPANY), contactId: JOHN })];
      await seed(ofCompany(OTHER_COMPANY));
      await seed(ofCompany(null));
      expect(new Set(expectOk(await run(supervisor, { companyId: COMPANY })).items.map((i) => i.id))).toEqual(new Set([acme1, acme2]));
      expect(expectOk(await run(supervisor, { contactId: JOHN })).items.map((i) => i.id)).toEqual([acme2]);
      expect(expectOk(await run(supervisor, { companyId: COMPANY, contactId: JOHN })).items.map((i) => i.id)).toEqual([acme2]);
    });

    it('never widens what the agent sees: the tickets of a product they have no role in stay out of the history', async () => {
      const mine = await seed(ofCompany(COMPANY));
      await seed({ ...ofCompany(COMPANY), productId: OTHER_PRODUCT });
      expect(expectOk(await run(ada, { companyId: COMPANY })).items.map((i) => i.id)).toEqual([mine]);
    });

    it.each([
      ['a company that is not an id', { companyId: 'acme' }, 'companyId'],
      ['a customer that is not an id', { contactId: 'jane@acme.example.com' }, 'contactId'],
    ])('refuses %s, reading nothing and never repeating it', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  describe('the discarded tickets (ADR-0024: not in the normal list; listed when asked for, with the same visibility)', () => {
    const DISCARDED_AT = new Date('2026-06-02T09:00:00.000Z');
    const discarded = (statusCategory: 'NEW' | 'OPEN' = 'NEW') => ({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: DISCARDED_AT, previous: { statusId: STATUS, statusCategory, workflowVersion: 1 } } }) as const;

    it('lists them only when asked, saying why and when, and with the status they had; the normal list never shows them', async () => {
      const [normal, gone] = [await seed(), await seed(discarded())];
      expect(expectOk(await run(ada)).items.map((i) => i.id)).toEqual([normal]);
      expect(expectOk(await run(ada, { discarded: false })).items.map((i) => i.id)).toEqual([normal]);
      const page = expectOk(await run(ada, { discarded: true }));
      expect(page.items.map((i) => i.id)).toEqual([gone]);
      expect(page.items[0]).toMatchObject({ statusId: STATUS, statusCategory: 'NEW', discard: { reason: 'SPAM', discardedAt: DISCARDED_AT } });
      expect(expectOk(await run(ada)).items[0]?.discard).toBeNull();
    });

    it('has the visibility of tickets: an agent and a supervisor see the discarded tickets of every team of their products, nobody else\'s', async () => {
      const [mine, theirs, elsewhere] = [await seed(discarded()), await seed({ ...discarded(), ownerTeamId: OTHER_TEAM }), await seed({ ...discarded(), productId: OTHER_PRODUCT })];
      expect(new Set(expectOk(await run(ada, { discarded: true })).items.map((i) => i.id))).toEqual(new Set([mine, theirs]));
      expect(new Set(expectOk(await run(supervisor, { discarded: true })).items.map((i) => i.id))).toEqual(new Set([mine, theirs]));
      expect(elsewhere).not.toBe(mine);
      expect(expectOk(await run(agent(ADA, null, [TEAM]), { discarded: true }))).toEqual({ items: [], nextCursor: null });
    });

    it('takes the sorts, the filters and the pages too', async () => {
      const [first, second, third] = [await seed({ minutes: 1, priority: 'LOW', ...discarded() }), await seed({ minutes: 2, priority: 'URGENT', ...discarded('OPEN') }), await seed({ minutes: 3, priority: 'LOW', ...discarded() })];
      expect(expectOk(await run(ada, { discarded: true, sort: 'priority' })).items.map((i) => i.id)).toEqual([second, third, first]);
      expect(expectOk(await run(ada, { discarded: true, statusCategories: ['OPEN'] })).items.map((i) => i.id)).toEqual([second]); // the category it had
      const page = expectOk(await run(ada, { discarded: true, limit: 2 }));
      expect(page.items.map((i) => i.id)).toEqual([third, second]);
      expect(expectOk(await run(ada, { discarded: true, limit: 2, cursor: page.nextCursor as string })).items.map((i) => i.id)).toEqual([first]);
    });
  });

  // ADR-0058 §4: the SLA of each row, read at the instant of the request; the «Vencidos» filter; the inbox order by the nearest due instant.
  describe('the SLA in the list (ADR-0058 §4)', () => {
    const NOW = new Date(T0 + 600 * 60_000);
    let terms: FakeSlaTermsDirectory;
    const clockAt = (state: SlaClockSnapshot['state'], over: Partial<SlaClockSnapshot> = {}): SlaClockSnapshot => ({ targetMinutes: 480, elapsedMinutes: 0, state, since: new Date(T0), dueAt: null, breachedAt: null, metAt: null, ...over });
    const slaOf = (firstResponse: SlaClockSnapshot, resolution: SlaClockSnapshot): TicketSlaSnapshot => ({ policyId: null, pausedForCustomerReply: false, firstResponse, resolution, noticesSent: [], suspended: false, firstResponseSuspended: false });
    const met = clockAt('STOPPED', { metAt: new Date(T0 + 30 * 60_000), elapsedMinutes: 30 });
    const idsOf = async (query: Omit<ListTicketsQuery, 'actor'>): Promise<string[]> => expectOk(await run(supervisor, query)).items.map((i) => i.id);
    const walk = async (query: Omit<ListTicketsQuery, 'actor'>): Promise<string[]> => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pages = 0; pages < 20; pages += 1) {
        const page = expectOk(await run(supervisor, { ...query, limit: 1, ...(cursor === undefined ? {} : { cursor }) }));
        seen.push(...page.items.map((i) => i.id));
        if (page.nextCursor === null) return seen;
        cursor = page.nextCursor;
      }
      throw new Error('the list never ends');
    };
    beforeEach(() => {
      terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn()); // every minute counts
      const sla = new TicketSlaReadout(terms, new FakeClock(NOW));
      list = new ListTickets(reader, new TicketListFilters(topics, new TicketAccessPolicy(), escalations, statuses, sla), sla);
    });

    it('reads each clock\'s standing at the instant of the request: on time, at risk, breached, paused, met', async () => {
      const id = await seed({ sla: slaOf(met, clockAt('RUNNING', { targetMinutes: 700, dueAt: new Date(T0 + 700 * 60_000) })) }); // 600 of 700 minutes: at risk
      const [late, paused] = [
        await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 480 * 60_000) })) }),
        await seed({ sla: slaOf(met, clockAt('PAUSED', { elapsedMinutes: 100, since: new Date(T0 + 100 * 60_000) })) }),
      ];
      const items = expectOk(await run(supervisor, { limit: 50 })).items;
      expect(items.find((i) => i.id === id)?.sla).toEqual({
        firstResponse: { state: 'MET', standing: 'MET', dueAt: null, breachedAt: null, metAt: new Date(T0 + 30 * 60_000) },
        resolution: { state: 'RUNNING', standing: 'AT_RISK', dueAt: new Date(T0 + 700 * 60_000), breachedAt: null, metAt: null },
      });
      expect(items.find((i) => i.id === late)?.sla?.resolution).toMatchObject({ state: 'RUNNING', standing: 'BREACHED', dueAt: new Date(T0 + 480 * 60_000) });
      expect(items.find((i) => i.id === paused)?.sla?.resolution).toEqual({ state: 'PAUSED', standing: 'PAUSED', dueAt: null, breachedAt: null, metAt: null });
    });

    it('shows no SLA for a ticket without clocks, nor for one of a product whose SLA is off now (ADR-0058 §8: no badge)', async () => {
      const without = await seed();
      const off = await seed({ productId: OTHER_PRODUCT, sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 480 * 60_000) })) });
      terms.configure(OTHER_PRODUCT, slaOn({ enabled: false, enabledAt: null }));
      const both: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }, { productId: OTHER_PRODUCT, role: 'SUPERVISOR' }], teamIds: [] };
      const items = expectOk(await list.execute({ actor: both, limit: 50 })).items;
      expect(items.find((i) => i.id === without)).not.toHaveProperty('sla');
      expect(items.find((i) => i.id === off)).not.toHaveProperty('sla');
    });

    // ADR-0135 §4, §5: the row sends `firstResponse: null` without a live first-response clock, and the filters and the due order read the resolution alone
    // (the `slaAtRisk` and `breached` filters of the MCP tools are these same criteria).
    it('sends `firstResponse: null` and lets the breached and at-risk filters and the due order read the resolution alone without a live first-response clock', async () => {
      const late = clockAt('RUNNING', { dueAt: new Date(T0 + 100 * 60_000) }); // past due at NOW
      const onTime = clockAt('RUNNING', { targetMinutes: 2000, dueAt: new Date(T0 + 2000 * 60_000) });
      const lateResolution = clockAt('RUNNING', { dueAt: new Date(T0 + 200 * 60_000) });
      const noClock = await seed({ sla: { ...slaOf(late, onTime), firstResponse: null } });
      const suspended = await seed({ sla: { ...slaOf(late, onTime), firstResponseSuspended: true, noticesSent: ['FIRST_RESPONSE.AT_RISK'] } });
      const noClockBreached = await seed({ sla: { ...slaOf(late, lateResolution), firstResponse: null } });
      const both = await seed({ sla: slaOf(late, onTime) }); // both clocks, as before: breached through the first response
      const items = expectOk(await run(supervisor, { limit: 50 })).items;
      expect(items.find((i) => i.id === noClock)?.sla).toMatchObject({ firstResponse: null, resolution: { standing: 'ON_TIME' } });
      expect(items.find((i) => i.id === suspended)?.sla).toMatchObject({ firstResponse: null, resolution: { standing: 'ON_TIME' } });
      expect(items.find((i) => i.id === both)?.sla?.firstResponse).toMatchObject({ standing: 'BREACHED' });
      expect((await idsOf({ breached: true })).sort()).toEqual([noClockBreached, both].sort());
      expect((await idsOf({ slaAtRisk: true })).sort()).toEqual([noClockBreached, both].sort());
      expect(await idsOf({ sort: 'due' })).toEqual([both, noClockBreached, noClock, suspended]);
    });

    it('lists only the breached tickets with `breached`, at the instant of the request, keeping the sort', async () => {
      const breached = await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 480 * 60_000) })) });
      const pausedLate = await seed({ sla: slaOf(met, clockAt('PAUSED', { breachedAt: new Date(T0 + 500 * 60_000) })) });
      await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 900 * 60_000) })) }); // still on time
      await seed();
      expect((await idsOf({ breached: true })).sort()).toEqual([breached, pausedLate].sort());
      expect(await idsOf({ breached: true, sort: 'triage' })).toEqual([breached, pausedLate]); // the running one's due instant first, then the paused one
      expect(await idsOf({ breached: false })).toHaveLength(4); // false asks for no filter
    });

    // ADR-0074 §1: «SLA at risk or breached», nearest due first: the Home's first section.
    it('lists the tickets at risk or breached with `slaAtRisk`, at the instant of the request, nearest due first with `due`', async () => {
      const breached = await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 480 * 60_000) })) });
      const atRisk = await seed({ sla: { ...slaOf(met, clockAt('RUNNING', { targetMinutes: 700, dueAt: new Date(T0 + 700 * 60_000) })), noticesSent: ['RESOLUTION.AT_RISK'] } });
      await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 900 * 60_000) })) }); // still on time
      await seed();
      expect(await idsOf({ slaAtRisk: true, sort: 'due' })).toEqual([breached, atRisk]);
      expect(await idsOf({ slaAtRisk: false })).toHaveLength(4); // false asks for no filter
      expect(await walk({ slaAtRisk: true, sort: 'due' })).toEqual([breached, atRisk]);
      const first = expectOk(await run(supervisor, { sort: 'due', limit: 1 }));
      expect(decodeListCursor(first.nextCursor as string).unwrap()).toMatchObject({ sort: 'due', id: breached, slaDueKey: new Date(T0 + 480 * 60_000) });
    });

    // ADR-0159 §6: «En riesgo» of the inbox, beside «Vencidos» and never over it.
    it('lists the tickets at risk that are not breached with `slaAtRiskOnly`, at the instant of the request', async () => {
      await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 480 * 60_000) })) }); // breached
      const atRisk = await seed({ sla: { ...slaOf(met, clockAt('RUNNING', { targetMinutes: 700, dueAt: new Date(T0 + 700 * 60_000) })), noticesSent: ['RESOLUTION.AT_RISK'] } });
      await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 900 * 60_000) })) }); // still on time
      expect(await idsOf({ slaAtRiskOnly: true })).toEqual([atRisk]);
      expect(await idsOf({ slaAtRiskOnly: false })).toHaveLength(3); // false asks for no filter
    });

    it('orders the triage list by the nearest due instant within each priority and pages it with that key in the cursor', async () => {
      const [later, sooner, none] = [
        await seed({ sla: slaOf(met, clockAt('RUNNING', { dueAt: new Date(T0 + 900 * 60_000) })) }),
        await seed({ sla: slaOf(clockAt('RUNNING', { dueAt: new Date(T0 + 700 * 60_000) }), clockAt('RUNNING', { dueAt: new Date(T0 + 1000 * 60_000) })) }),
        await seed(),
      ];
      expect(await idsOf({ sort: 'triage' })).toEqual([sooner, later, none]);
      const first = expectOk(await run(supervisor, { sort: 'triage', limit: 1 }));
      expect(decodeListCursor(first.nextCursor as string).unwrap()).toMatchObject({ sort: 'triage', id: sooner, slaDueKey: new Date(T0 + 700 * 60_000) });
      expect(await walk({ sort: 'triage' })).toEqual([sooner, later, none]);
      expect(decodeListCursor(expectOk(await run(supervisor, { sort: 'triage', limit: 2 })).nextCursor as string).unwrap()).toMatchObject({ id: later });
      expect(NO_SLA_DUE.getTime()).toBe(8.64e15);
    });
  });

  describe('who may list (golden rule 9)', () => {
    it.each<[string, ActorRef]>([
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false }],
      ['a service, even with tickets:read', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s: a list is for agents', async (_, actor) => {
      await seed();
      const asked = vi.spyOn(reader, 'page');
      expectErr(await run(actor), TicketListNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  // ADR-0063 §1: a specialist has a role in the product, so they read every ticket of it; the history of a customer (ADR-0057 §4) needs no escalation to show
  // them a ticket, and the escalations are not asked.
  describe('the history of a customer for a specialist (ADR-0057 §4 with ADR-0063)', () => {
    const SPECIALISTS = '00000000-0000-7000-8000-0000000000b9';
    const specialist = agent(GRACE, 'AGENT', [SPECIALISTS]);

    it('lists every ticket of the customer in the product, escalated or not, without asking the escalations', async () => {
      const [escalated, plain] = [await seed({ minutes: 1 }), await seed({ minutes: 2, ownerTeamId: OTHER_TEAM })];
      escalatedTo.set(escalated, [SPECIALISTS]);
      expect(expectOk(await run(specialist, { contactId: JANE })).items.map((i) => i.id)).toEqual([plain, escalated]);
      expect(escalations.asked).toBe(0);
    });

    it('shows them in the inbox and every other list too', async () => {
      const ticket = await seed();
      expect(expectOk(await run(specialist)).items.map((i) => i.id)).toEqual([ticket]);
      expect(expectOk(await run(specialist, { productId: PRODUCT })).items.map((i) => i.id)).toEqual([ticket]);
    });

    it('needs a role in the product of the ticket: a member of the escalated team without one reads nothing', async () => {
      const escalated = await seed();
      escalatedTo.set(escalated, [SPECIALISTS]);
      expect(expectOk(await run(agent(GRACE, 'AGENT', [SPECIALISTS], OTHER_PRODUCT), { contactId: JANE })).items).toEqual([]);
      expect(expectOk(await run(agent(GRACE, null, [SPECIALISTS]), { contactId: JANE })).items).toEqual([]);
    });

    it('leaves a discarded escalated ticket out unless the discarded ones are asked for', async () => {
      const gone = await seed({ ownerTeamId: OTHER_TEAM, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
      escalatedTo.set(gone, [SPECIALISTS]);
      expect(expectOk(await run(specialist, { contactId: JANE })).items).toEqual([]);
      expect(expectOk(await run(specialist, { contactId: JANE, discarded: true })).items.map((i) => i.id)).toEqual([gone]);
    });

    it('does not ask the escalations for a supervisor, who already sees every ticket of the product', async () => {
      await seed();
      await run(supervisor, { contactId: JANE });
      expect(escalations.asked).toBe(0);
    });
  });

  // ADR-0191 §5: the data are there and nobody uses them: the row keeps its figures, and only the privacy officer reads who it is of.
  describe('a frozen ticket', () => {
    const frozenAt = new Date('2027-01-09T12:00:00.000Z');
    const FIELD = '00000000-0000-7000-8000-0000000000f9';
    const officer = { ...ada, privacyOfficer: true } as ActorRef;
    const frozenTicket = () =>
      seed({
        frozenAt, subject: 'Jane owes us', contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: OTHER_TEAM }, importedFrom: 'ZENDESK', source: 'EMAIL', externalId: 'zendesk:4711',
        customFields: [{ fieldId: FIELD, key: 'who', type: 'TEXT', fill: 'MANUAL', value: 'Jane' }],
      });

    it('shows an agent its figures and nothing of its person', async () => {
      const id = await frozenTicket();
      const [row] = expectOk(await run(ada, { customFieldColumns: [FIELD] })).items;
      expect(row).toMatchObject({ id, statusId: STATUS, frozenAt, contentWithheld: true, subject: null, excerpt: '', companyTagIds: [], customFields: [], contact: { contactId: '00000000-0000-7000-8000-000000000000', companyId: null } });
      expect(row).not.toHaveProperty('importedFrom');
      expect(JSON.stringify(row)).not.toMatch(/Jane|4711|invoice/i);
    });

    it('shows the privacy officer the row whole, and marks no other', async () => {
      const [id, other] = [await frozenTicket(), await seed()];
      const rows = expectOk(await run(officer, { customFieldColumns: [FIELD] })).items;
      const rowOf = (ticketId: string) => rows.find((row) => row.id === ticketId);
      expect(rowOf(id)).toMatchObject({ frozenAt, subject: 'Jane owes us', externalNumber: '4711', contact: { displayName: 'Jane Doe', contactId: JANE }, customFields: [{ value: 'Jane' }] });
      expect(rowOf(id)).not.toHaveProperty('contentWithheld');
      expect(rowOf(other)).not.toHaveProperty('frozenAt');
      expect(rowOf(other)).not.toHaveProperty('contentWithheld');
    });

    it('is not found by what it withholds: who it is of, their company, its number in the other help desk', async () => {
      const id = await frozenTicket();
      const found = async (actor: ActorRef, query: Omit<ListTicketsQuery, 'actor'>) => expectOk(await run(actor, query)).items.map((item) => item.id);
      for (const query of [{ contactId: JANE }, { companyId: OTHER_TEAM }, { zendeskNumber: '4711' }]) {
        expect(await found(ada, query)).toEqual([]);
        expect(await found(officer, query)).toEqual([id]);
      }
      expect(await found(ada, { priorities: ['NORMAL'] })).toEqual([id]); // a figure of it
    });
  });
});
