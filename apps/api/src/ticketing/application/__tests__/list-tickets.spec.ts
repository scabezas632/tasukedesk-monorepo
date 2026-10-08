import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { ListTickets } from '../list-tickets.js';
import type { ListTicketsQuery } from '../list-tickets.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { decodeTicketCursor, encodeTicketCursor } from '../ticket-cursor.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  agentId,
  platformAdmin: false,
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
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', reason: 'test' } });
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

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    list = new ListTickets(reader, new TicketAccessPolicy());
  });

  describe('what the agent gets', () => {
    it('their tickets newest first, each with the facts of the ticket and the requester without an address', async () => {
      const [older, newer] = [await seed({ minutes: 1 }), await seed({ minutes: 2 })];
      const page = expectOk(await run(ada));
      expect(page.items.map((i) => i.id)).toEqual([newer, older]);
      expect(page.nextCursor).toBeNull();
      expect(page.items[0]).toMatchObject({ productId: PRODUCT, ownerTeamId: TEAM, statusCategory: 'NEW', contact: { contactId: JANE, displayName: 'Jane Doe', companyId: null } });
      expect(JSON.stringify(page)).not.toContain('jane@acme');
    });

    it('only the tickets they may see: their teams, and every team for a supervisor (the scope is the one of the policy)', async () => {
      const [mine, theirs, elsewhere] = [await seed(), await seed({ ownerTeamId: OTHER_TEAM }), await seed({ productId: OTHER_PRODUCT })];
      expect(expectOk(await run(ada)).items.map((i) => i.id)).toEqual([mine]);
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
      await run(supervisor, { productId: PRODUCT.toUpperCase(), ownerTeamId: TEAM, statusCategory: 'OPEN', assignee: ADA.toUpperCase() });
      await run(supervisor, { assignee: 'unassigned' });
      expect(asked.mock.calls[0]?.[0]).toMatchObject({ productId: PRODUCT, ownerTeamId: TEAM, statusCategory: 'OPEN', assignee: { agentId: ADA } });
      expect(asked.mock.calls[1]?.[0]).toMatchObject({ assignee: 'UNASSIGNED' });
    });

    it('reads "me" as the agent who asks: the personal inbox', async () => {
      const [mine] = [await seed({ assigneeId: ADA }), await seed({ assigneeId: GRACE }), await seed({ assigneeId: null })];
      expect(expectOk(await run(ada, { assignee: 'me' })).items.map((i) => i.id)).toEqual([mine]);
    });

    it('answers the unassigned queue of a team, and the tickets of a status category', async () => {
      const [free, open] = [await seed({ assigneeId: null }), await seed({ assigneeId: ADA, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 } })];
      expect(expectOk(await run(ada, { assignee: 'unassigned', ownerTeamId: TEAM })).items.map((i) => i.id)).toEqual([free]);
      expect(expectOk(await run(ada, { statusCategory: 'OPEN' })).items.map((i) => i.id)).toEqual([open]);
    });

    it.each([
      ['a product that is not an id', { productId: 'ibu' }, 'productId'],
      ['an owner team that is not an id', { ownerTeamId: 'help-desk' }, 'ownerTeamId'],
      ['a status category outside the six', { statusCategory: 'DISCARDED' }, 'statusCategory'],
      ['a status category in lower case', { statusCategory: 'open' }, 'statusCategory'],
      ['an assignee that is neither an id, "me" nor "unassigned"', { assignee: 'ada' }, 'assignee'],
    ])('refuses %s, reading nothing', async (_, query, field) => {
      const asked = vi.spyOn(reader, 'page');
      expect(expectErr(await run(ada, query), InvalidTicketQueryError).field).toBe(field);
      expect(asked).not.toHaveBeenCalled();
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
      expect(decodeTicketCursor(page.nextCursor as string).unwrap()).toEqual({ createdAt: last.createdAt, id: last.id });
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
      await seed({ ownerTeamId: OTHER_TEAM });
      const mine = await seed();
      const farFuture = encodeTicketCursor({ createdAt: new Date(T0 + 365 * 86_400_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff' });
      expect(expectOk(await run(ada, { cursor: farFuture })).items.map((i) => i.id)).toEqual([mine]);
    });
  });

  describe('who may list (golden rule 9)', () => {
    it.each<[string, ActorRef]>([
      ['a customer', { type: 'CONTACT', contactId: JANE, productId: PRODUCT, companyScope: false }],
      ['a service, even with tickets:read', { type: 'SERVICE', productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:read'] }],
      ['the system', { type: 'SYSTEM', reason: 'scheduler' }],
    ])('refuses %s: a list is for agents', async (_, actor) => {
      await seed();
      const asked = vi.spyOn(reader, 'page');
      expectErr(await run(actor), TicketListNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
