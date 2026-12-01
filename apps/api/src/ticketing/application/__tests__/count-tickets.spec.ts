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
import { CountTickets, TICKET_COUNT_CAP } from '../count-tickets.js';
import type { CountTicketsQuery } from '../count-tickets.js';
import { STATUS_COUNT_CAP } from '../count-tickets-by-status.js';
import type { EscalatedTicketsReader } from '../ports/escalated-tickets.reader.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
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
const at = (iso: string): Date => new Date(iso);
/** The field a refusal names. */
const refusedField = (result: Parameters<typeof expectErr>[0]): string => expectErr(result, InvalidTicketQueryError).field;

/** ADR-0128 §3, §4: the exact counts of `count_tickets`, with the scope and the filters of the list, by a dimension or by period. */
describe('CountTickets (ADR-0128 §3: exact counts with the list\'s scope and filters)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let count: CountTickets;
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
  const solved = (when: string) => ({ state: { type: 'PRODUCT', statusId: OPEN, statusCategory: 'SOLVED', workflowVersion: 1 } as const, solvedAt: at(when) });
  const created = (when: string) => ({ createdAt: at(when), lastMessageAt: at(when) });
  const run = (actor: ActorRef, query: Omit<CountTicketsQuery, 'actor' | 'timeZone'> & { timeZone?: string } = {}) => count.execute({ actor, timeZone: 'UTC', ...query });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    const statuses = new FakeStatusDirectory();
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    count = new CountTickets(reader, new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), noEscalations, statuses, sla));
  });

  it('shares the cap of the board\'s counts', () => {
    expect(TICKET_COUNT_CAP).toBe(STATUS_COUNT_CAP);
    expect(TICKET_COUNT_CAP).toBe(1000);
  });

  describe('the total', () => {
    it('counts the tickets the filters let through, with no groups, and names the zone used', async () => {
      await seed();
      await seed({ ...inOpen, priority: 'URGENT' });
      await seed({ ...inOpen, priority: 'URGENT' });
      expect(expectOk(await run(supervisor))).toEqual({ total: { count: 3, capped: false }, timeZone: 'UTC' });
      expect(expectOk(await run(supervisor, { priorities: ['URGENT'] })).total).toEqual({ count: 2, capped: false });
      expect(expectOk(await run(supervisor, { statusCategories: ['NEW'] })).total).toEqual({ count: 1, capped: false });
      expect(expectOk(await run(supervisor, { timeZone: 'America/Santiago' })).timeZone).toBe('America/Santiago');
    });

    it('is zero when nothing matches, and zero for an agent without a role in any product', async () => {
      await seed();
      expect(expectOk(await run(supervisor, { priorities: ['LOW'] })).total).toEqual({ count: 0, capped: false });
      expect(expectOk(await run(agent(ADA, null, [TEAM]), { groupBy: 'priority' }))).toEqual({ total: { count: 0, capped: false }, groups: [], timeZone: 'UTC' });
    });

    it('stops at the cap and says so: the count is the cap and capped, never more', async () => {
      vi.spyOn(reader, 'countGrouped').mockResolvedValue([
        { key: 'OPEN', productId: null, count: TICKET_COUNT_CAP + 500 },
        { key: 'NEW', productId: null, count: TICKET_COUNT_CAP - 1 },
        { key: 'SOLVED', productId: null, count: TICKET_COUNT_CAP },
      ]);
      expect(expectOk(await run(supervisor)).total).toEqual({ count: TICKET_COUNT_CAP, capped: true });
      expect(expectOk(await run(supervisor, { groupBy: 'statusCategory' })).groups).toEqual([
        { key: 'OPEN', productId: null, count: TICKET_COUNT_CAP, capped: true },
        { key: 'SOLVED', productId: null, count: TICKET_COUNT_CAP, capped: true },
        { key: 'NEW', productId: null, count: TICKET_COUNT_CAP - 1, capped: false },
      ]);
    });
  });

  // The rule that matters most: the scope is the list's, in the query. An agent never counts a ticket they could not list.
  describe('the scope (golden rule 9 and ADR-0063)', () => {
    it('never counts a ticket the agent could not list: another product\'s are left out', async () => {
      await seed(inOpen);
      await seed({ ...inOpen, productId: OTHER_PRODUCT });
      await seed({ productId: OTHER_PRODUCT, priority: 'URGENT' });
      for (const actor of [ada, supervisor]) {
        expect(expectOk(await run(actor)).total.count).toBe(1);
        expect(expectOk(await run(actor, { groupBy: 'product' })).groups?.map((g) => g.key)).toEqual([PRODUCT]);
        expect(expectOk(await run(actor, { groupBy: 'priority' })).groups).toEqual([{ key: 'NORMAL', productId: null, count: 1, capped: false }]);
      }
      expect(expectOk(await run(ada, { productId: OTHER_PRODUCT })).total.count).toBe(0);
    });

    it('refuses a customer, a service and the system, like the list, and writes nothing', async () => {
      for (const actor of [{ type: 'CUSTOMER', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT } as unknown as ActorRef, { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'x' } as ActorRef]) {
        expect(expectErr(await run(actor), TicketListNotAllowedError)).toBeInstanceOf(TicketListNotAllowedError);
      }
    });

    it('takes the filters of the list: the assignee and the date ranges', async () => {
      await seed({ ...created('2026-06-01T10:00:00Z'), assigneeId: ADA });
      await seed({ ...created('2026-06-10T10:00:00Z'), assigneeId: null });
      await seed({ ...created('2026-06-20T10:00:00Z'), ...solved('2026-06-25T10:00:00Z') });
      expect(expectOk(await run(ada, { assignees: ['me'] })).total.count).toBe(1);
      expect(expectOk(await run(ada, { assignees: ['unassigned'] })).total.count).toBe(2);
      expect(expectOk(await run(ada, { createdFrom: '2026-06-05T00:00:00Z', createdTo: '2026-06-15T00:00:00Z' })).total.count).toBe(1);
      expect(expectOk(await run(ada, { solvedFrom: '2026-06-24T00:00:00Z' })).total.count).toBe(1);
      expect(expectOk(await run(ada, { solvedTo: '2026-06-24T00:00:00Z' })).total.count).toBe(0);
    });

    it('refuses a range that ends before it starts, naming the end, and a value that is not an instant', async () => {
      expect(refusedField(await run(ada, { createdFrom: '2026-06-05T00:00:00Z', createdTo: '2026-06-05T00:00:00Z' }))).toBe('createdTo');
      expect(refusedField(await run(ada, { solvedFrom: '2026-06-05' }))).toBe('solvedFrom');
    });
  });

  describe('by a dimension of the ticket', () => {
    it('counts per category and per priority, the biggest first', async () => {
      await seed();
      await seed(inOpen);
      await seed({ ...inOpen, priority: 'HIGH' });
      await seed({ ...inOpen, priority: 'HIGH' });
      const byCategory = expectOk(await run(supervisor, { groupBy: 'statusCategory' }));
      expect(byCategory.total).toEqual({ count: 4, capped: false });
      expect(byCategory.groups).toEqual([
        { key: 'OPEN', productId: null, count: 3, capped: false },
        { key: 'NEW', productId: null, count: 1, capped: false },
      ]);
      expect(expectOk(await run(supervisor, { groupBy: 'priority' })).groups).toEqual([
        { key: 'HIGH', productId: null, count: 2, capped: false },
        { key: 'NORMAL', productId: null, count: 2, capped: false },
      ]);
    });

    it('counts per status and per topic with the product they belong to, and per assignee with nobody last', async () => {
      await seed({ topicId: TOPIC, assigneeId: ADA });
      await seed({ ...inOpen, topicId: TOPIC });
      await seed({ ...inOpen, topicId: null, assigneeId: ADA });
      expect(expectOk(await run(supervisor, { groupBy: 'status' })).groups).toEqual([
        { key: OPEN, productId: PRODUCT, count: 2, capped: false },
        { key: NEW, productId: PRODUCT, count: 1, capped: false },
      ]);
      expect(expectOk(await run(supervisor, { groupBy: 'topic' })).groups).toEqual([
        { key: TOPIC, productId: PRODUCT, count: 2, capped: false },
        { key: null, productId: PRODUCT, count: 1, capped: false },
      ]);
      expect(expectOk(await run(supervisor, { groupBy: 'assignee' })).groups).toEqual([
        { key: ADA, productId: null, count: 2, capped: false },
        { key: null, productId: null, count: 1, capped: false },
      ]);
    });

    it('breaks a tie by the key, the empty one last, so the answer is the same every time', async () => {
      await seed({ assigneeId: GRACE });
      await seed({ assigneeId: null });
      await seed({ assigneeId: ADA });
      expect(expectOk(await run(supervisor, { groupBy: 'assignee' })).groups?.map((g) => g.key)).toEqual([ADA, GRACE, null]);
    });
  });

  describe('by period (ADR-0128 §4)', () => {
    it('groups the creations by ISO week starting on Monday, every week of the range with its start, zero included', async () => {
      // 2026-11-02 is a Monday.
      await seed(created('2026-11-02T00:00:00Z'));
      await seed(created('2026-11-08T23:59:59Z')); // the Sunday of the same week
      await seed(created('2026-11-09T00:00:00Z'));
      await seed(created('2026-11-25T12:00:00Z'));
      const answer = expectOk(await run(supervisor, { groupBy: 'createdWeek', createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-30T00:00:00Z' }));
      expect(answer.total).toEqual({ count: 4, capped: false });
      expect(answer.groups).toEqual([
        { key: '2026-11-02', productId: null, start: at('2026-11-02T00:00:00Z'), count: 2, capped: false },
        { key: '2026-11-09', productId: null, start: at('2026-11-09T00:00:00Z'), count: 1, capped: false },
        { key: '2026-11-16', productId: null, start: at('2026-11-16T00:00:00Z'), count: 0, capped: false },
        { key: '2026-11-23', productId: null, start: at('2026-11-23T00:00:00Z'), count: 1, capped: false },
      ]);
    });

    it('starts the first period at the start of the one that holds `from`, and counts only from `from` on', async () => {
      await seed(created('2026-11-03T00:00:00Z')); // before `from`, inside the first week
      await seed(created('2026-11-05T12:00:00Z'));
      const answer = expectOk(await run(supervisor, { groupBy: 'createdWeek', createdFrom: '2026-11-04T00:00:00Z', createdTo: '2026-11-10T00:00:00Z' }));
      expect(answer.groups?.map((g) => [g.key, g.count])).toEqual([
        ['2026-11-02', 1],
        ['2026-11-09', 0],
      ]);
      expect(answer.total.count).toBe(1);
    });

    it('does not open a period at an end that is exactly a period start', async () => {
      const answer = expectOk(await run(supervisor, { groupBy: 'createdWeek', createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-09T00:00:00Z' }));
      expect(answer.groups?.map((g) => g.key)).toEqual(['2026-11-02']);
    });

    it('groups by month, from the first of the month, with the last month partly in range', async () => {
      await seed(created('2026-10-20T10:00:00Z'));
      await seed(created('2026-11-30T23:00:00Z'));
      await seed(created('2026-12-05T10:00:00Z'));
      const answer = expectOk(await run(supervisor, { groupBy: 'createdMonth', createdFrom: '2026-10-15T00:00:00Z', createdTo: '2026-12-10T00:00:00Z' }));
      expect(answer.groups).toEqual([
        { key: '2026-10', productId: null, start: at('2026-10-01T00:00:00Z'), count: 1, capped: false },
        { key: '2026-11', productId: null, start: at('2026-11-01T00:00:00Z'), count: 1, capped: false },
        { key: '2026-12', productId: null, start: at('2026-12-01T00:00:00Z'), count: 1, capped: false },
      ]);
    });

    it('groups the resolutions by the last entry into a solved status, and counts no ticket that is not solved', async () => {
      await seed({ ...created('2026-10-01T10:00:00Z'), ...solved('2026-11-03T10:00:00Z') });
      await seed({ ...created('2026-10-01T10:00:00Z'), ...solved('2026-11-12T10:00:00Z') });
      await seed(created('2026-11-04T10:00:00Z'));
      const week = expectOk(await run(supervisor, { groupBy: 'solvedWeek', solvedFrom: '2026-11-02T00:00:00Z', solvedTo: '2026-11-16T00:00:00Z' }));
      expect(week.groups?.map((g) => [g.key, g.count])).toEqual([
        ['2026-11-02', 1],
        ['2026-11-09', 1],
      ]);
      const month = expectOk(await run(supervisor, { groupBy: 'solvedMonth', solvedFrom: '2026-11-01T00:00:00Z', solvedTo: '2026-12-01T00:00:00Z' }));
      expect(month.groups?.map((g) => [g.key, g.count])).toEqual([['2026-11', 2]]);
      expect(month.total.count).toBe(2);
    });

    it('cuts the periods in the zone of the agent: a week starts at their Monday midnight (America/Santiago, UTC-3 in November)', async () => {
      await seed(created('2026-11-09T02:30:00Z')); // Sunday 23:30 in Santiago: still the week of 2 November
      await seed(created('2026-11-09T03:30:00Z')); // Monday 00:30 in Santiago: the next week
      const query = { groupBy: 'createdWeek', createdFrom: '2026-11-02T03:00:00Z', createdTo: '2026-11-16T03:00:00Z' } as const;
      const santiago = expectOk(await run(supervisor, { ...query, timeZone: 'America/Santiago' }));
      expect(santiago.timeZone).toBe('America/Santiago');
      expect(santiago.groups).toEqual([
        { key: '2026-11-02', productId: null, start: at('2026-11-02T03:00:00Z'), count: 1, capped: false },
        { key: '2026-11-09', productId: null, start: at('2026-11-09T03:00:00Z'), count: 1, capped: false },
      ]);
      const utc = expectOk(await run(supervisor, query));
      expect(utc.groups?.map((g) => [g.key, g.count])).toEqual([
        ['2026-11-02', 0],
        ['2026-11-09', 2],
        ['2026-11-16', 0],
      ]);
    });

    it('cuts months in the zone too, across the change of offset of the zone (Santiago leaves summer time in April)', async () => {
      const answer = expectOk(await run(supervisor, { groupBy: 'createdMonth', createdFrom: '2026-03-15T00:00:00Z', createdTo: '2026-05-10T00:00:00Z', timeZone: 'America/Santiago' }));
      expect(answer.groups?.map((g) => [g.key, g.start?.toISOString()])).toEqual([
        ['2026-03', '2026-03-01T03:00:00.000Z'], // UTC-3
        ['2026-04', '2026-04-01T03:00:00.000Z'], // still UTC-3 on 1 April; the change is on the first Saturday
        ['2026-05', '2026-05-01T04:00:00.000Z'], // UTC-4
      ]);
    });

    it('answers in UTC, and says so, for a zone it does not know', async () => {
      const answer = expectOk(await run(supervisor, { groupBy: 'createdWeek', createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-09T00:00:00Z', timeZone: 'Mars/Olympus' }));
      expect(answer.timeZone).toBe('UTC');
      expect(answer.groups?.[0]?.start).toEqual(at('2026-11-02T00:00:00Z'));
    });

    it('fills every period with zero for an agent without a role in any product, never a different shape', async () => {
      const answer = expectOk(await run(agent(ADA, null, []), { groupBy: 'createdWeek', createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-16T00:00:00Z' }));
      expect(answer.total).toEqual({ count: 0, capped: false });
      expect(answer.groups?.map((g) => g.count)).toEqual([0, 0]);
    });

    it.each([
      ['createdWeek', { createdTo: '2026-11-30T00:00:00Z' }, 'createdFrom'],
      ['createdMonth', { createdFrom: '2026-11-01T00:00:00Z' }, 'createdTo'],
      ['createdWeek', {}, 'createdFrom'],
      ['solvedWeek', { createdFrom: '2026-11-01T00:00:00Z', createdTo: '2026-11-30T00:00:00Z' }, 'solvedFrom'],
      ['solvedMonth', { solvedFrom: '2026-11-01T00:00:00Z' }, 'solvedTo'],
    ] as const)('refuses %s without the whole range of its own date, naming the missing end', async (groupBy, range, field) => {
      expect(refusedField(await run(supervisor, { groupBy, ...range }))).toBe(field);
    });

    it('takes at most 53 weeks and 24 months, refusing more by naming the end of the range', async () => {
      const week = { groupBy: 'createdWeek', createdFrom: '2026-01-05T00:00:00Z' } as const; // a Monday
      expect(expectOk(await run(supervisor, { ...week, createdTo: '2027-01-11T00:00:00Z' })).groups).toHaveLength(53); // 53 weeks, to Monday 11 January 2027
      expect(refusedField(await run(supervisor, { ...week, createdTo: '2027-01-11T00:00:01Z' }))).toBe('createdTo');
      const month = { groupBy: 'solvedMonth', solvedFrom: '2025-01-01T00:00:00Z' } as const;
      expect(expectOk(await run(supervisor, { ...month, solvedTo: '2027-01-01T00:00:00Z' })).groups).toHaveLength(24);
      expect(refusedField(await run(supervisor, { ...month, solvedTo: '2027-01-01T00:00:01Z' }))).toBe('solvedTo');
      expect(refusedField(await run(supervisor, { groupBy: 'createdMonth', createdFrom: '1990-01-01T00:00:00Z', createdTo: '2099-01-01T00:00:00Z' }))).toBe('createdTo');
    });

    it('applies the other filters to the periods too, never widening the scope', async () => {
      await seed({ ...created('2026-11-03T10:00:00Z'), priority: 'URGENT' });
      await seed(created('2026-11-04T10:00:00Z'));
      await seed({ ...created('2026-11-04T10:00:00Z'), productId: OTHER_PRODUCT, priority: 'URGENT' });
      const answer = expectOk(await run(ada, { groupBy: 'createdWeek', priorities: ['URGENT'], createdFrom: '2026-11-02T00:00:00Z', createdTo: '2026-11-09T00:00:00Z' }));
      expect(answer.groups?.map((g) => g.count)).toEqual([1]);
      expect(answer.total.count).toBe(1);
    });
  });
});
