import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeCustomFieldFormDirectory, FakeSlaTermsDirectory, FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketQueryError } from '../../domain/ticketing.errors.js';
import { ListTickets } from '../list-tickets.js';
import type { ListTicketsQuery } from '../list-tickets.js';
import type { StatusPlace } from '../ports/status-board.directory.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { decodeColumnCursor, decodeListCursor } from '../ticket-cursor.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const S_NEW = '00000000-0000-7000-8000-0000000000c1';
const S_OPEN = '00000000-0000-7000-8000-0000000000c2';
const S_SOLVED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const ZOE = '00000000-0000-7000-8000-0000000000e3';
const FIELD = '00000000-0000-7000-8000-00000000f201';
const ARCHIVED_FIELD = '00000000-0000-7000-8000-00000000f202';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const supervisor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] };

// ADR-0161 §5, §9: the order by any column of the inbox, as the use case resolves it (names, statuses and options into ordered ids) and pages it.
describe('ListTickets: the order by a column (ADR-0161 §5, §9)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let list: ListTickets;
  let sequence = 0;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const places: StatusPlace[] = [
    { statusId: S_OPEN, productId: PRODUCT, category: 'OPEN', name: 'En curso', archived: false },
    { statusId: S_NEW, productId: PRODUCT, category: 'NEW', name: 'Nuevo', archived: false },
    { statusId: S_SOLVED, productId: PRODUCT, category: 'SOLVED', name: 'Resuelto', archived: false },
  ];
  const names = new Map([[ADA, 'Ada'], [GRACE, 'grace'], [ZOE, 'Álvaro Zoe']]); // by name: Álvaro Zoe, Ada? no: Ada, Álvaro Zoe, grace

  const seed = async (override: Partial<TicketSnapshot> & { minutes?: number; statusId?: string; statusCategory?: 'NEW' | 'OPEN' | 'SOLVED' } = {}): Promise<string> => {
    sequence += 1;
    const { minutes = sequence, statusId, statusCategory, ...rest } = override;
    const opened = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', sequence)), productId: PRODUCT, ownerTeamId: TEAM, statusId: S_NEW, workflowVersion: 1, source: 'API', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ctx.nextId(), firstMessageBody: 'x' },
        ctx,
      ),
    );
    const base = opened.toSnapshot();
    const state = statusId === undefined ? base.state : { type: 'PRODUCT' as const, statusId, statusCategory: statusCategory ?? 'NEW', workflowVersion: 1 };
    const snapshot: TicketSnapshot = { ...base, state, version: 0, createdAt: new Date(T0 + minutes * 60_000), lastMessageAt: new Date(T0 + minutes * 60_000), ...rest };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const run = (query: Omit<ListTicketsQuery, 'actor'> = {}, actor: ActorRef = supervisor) => list.execute({ actor, ...query });
  /** The pages of two, each with the cursor the one before answered: what a client sees. */
  const walk = async (query: Omit<ListTicketsQuery, 'actor'>): Promise<string[]> => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 20; pages += 1) {
      const page = expectOk(await run({ ...query, limit: 2, ...(cursor === undefined ? {} : { cursor }) }));
      seen.push(...page.items.map((item) => item.id));
      if (page.nextCursor === null) return seen;
      cursor = page.nextCursor;
    }
    throw new Error('The walk does not end');
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, S_NEW, 'NEW');
    statuses.set(PRODUCT, S_OPEN, 'OPEN');
    statuses.set(PRODUCT, S_SOLVED, 'SOLVED');
    const catalogs = new FakeCustomFieldFormDirectory();
    catalogs.define(PRODUCT, [
      aCustomField({ id: FIELD, key: 'priority_level', type: 'SELECT', options: [{ value: 'low', label: 'Bajo' }, { value: 'high', label: 'Alto' }] }),
      aCustomField({ id: ARCHIVED_FIELD, key: 'old', type: 'NUMBER', archived: true }),
    ]);
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), new FakeClock());
    const noEscalations = { teamsOf: () => Promise.resolve([]), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()), ticketIdsEscalatedTo: () => Promise.resolve([]) };
    const filters = new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), noEscalations, statuses, sla, catalogs);
    list = new ListTickets(reader, filters, sla, undefined, {
      agentNames: { displayNamesOf: (agentIds) => Promise.resolve(new Map(agentIds.flatMap((id) => (names.has(id) ? [[id, names.get(id) as string] as const] : [])))) },
      statuses: { statusesOf: (productIds) => Promise.resolve(places.filter((place) => productIds.includes(place.productId))) },
      customFields: catalogs,
    });
  });

  describe('what is refused (422 INVALID_TICKET_QUERY naming the parameter)', () => {
    it.each([
      ['a direction with an order that has none', { sort: 'newest', direction: 'asc' }, 'direction'],
      ['a direction without an order', { direction: 'desc' }, 'direction'],
      ['a direction that is neither asc nor desc', { sort: 'subject', direction: 'up' }, 'direction'],
      ['a field to order by with another order', { sort: 'subject', sortCustomFieldId: FIELD }, 'sortCustomFieldId'],
      ['a field to order by without an order', { sortCustomFieldId: FIELD }, 'sortCustomFieldId'],
      ['an order by a custom field without a product', { sort: 'customField', sortCustomFieldId: FIELD }, 'productId'],
      ['an order by a custom field without its field', { sort: 'customField', productId: PRODUCT }, 'sortCustomFieldId'],
      ['a field that is not an id', { sort: 'customField', productId: PRODUCT, sortCustomFieldId: 'price' }, 'sortCustomFieldId'],
      ['a field the product does not have', { sort: 'customField', productId: PRODUCT, sortCustomFieldId: '00000000-0000-7000-8000-00000000f999' }, 'sortCustomFieldId'],
      ['an archived field', { sort: 'customField', productId: PRODUCT, sortCustomFieldId: ARCHIVED_FIELD }, 'sortCustomFieldId'],
      ['an order that does not exist', { sort: 'colour' }, 'sort'],
    ])('%s', async (_, query, field) => {
      expect(expectErr(await run(query), InvalidTicketQueryError).field).toBe(field);
    });
  });

  describe('what stays as it was', () => {
    it('priority and due without a direction are the orders of before, with their own cursors', async () => {
      await seed({ priority: 'URGENT' });
      await seed({});
      await seed({ priority: 'LOW' });
      const page = expectOk(await run({ sort: 'priority', limit: 1 }));
      expect(decodeListCursor(page.nextCursor as string).unwrap().sort).toBe('priority');
      expect(decodeColumnCursor(page.nextCursor as string).isNone()).toBe(true);
    });

    it('priority with a direction is the order of a column, with a cursor of a column', async () => {
      const [low, urgent] = [await seed({ priority: 'LOW' }), await seed({ priority: 'URGENT' })];
      await seed({});
      expect(expectOk(await run({ sort: 'priority', direction: 'desc', limit: 1 })).items.map((item) => item.id)).toEqual([low]);
      const page = expectOk(await run({ sort: 'priority', direction: 'asc', limit: 1 }));
      expect(page.items[0]?.id).toBe(urgent);
      expect(decodeColumnCursor(page.nextCursor as string).unwrap()).toEqual({ sort: 'priority', direction: 'asc', id: urgent });
    });
  });

  describe('the orders and their pages', () => {
    it('orders by subject in both directions, paging two by two with a cursor that carries no subject', async () => {
      const [b, a, none] = [await seed({ subject: 'Banana secreta' }), await seed({ subject: 'álamo secreto' }), await seed({ subject: null })];
      expect(expectOk(await run({ sort: 'subject' })).items.map((item) => item.id)).toEqual([a, b, none]);
      expect(await walk({ sort: 'subject', direction: 'asc' })).toEqual([a, b, none]);
      expect(await walk({ sort: 'subject', direction: 'desc' })).toEqual([b, a, none]);
      const cursor = expectOk(await run({ sort: 'subject', limit: 1 })).nextCursor as string;
      expect(Buffer.from(cursor, 'base64url').toString('utf8')).not.toMatch(/secret|lamo|Banana/i);
    });

    it('orders by status as the board does: the category in the order a ticket travels, then the name', async () => {
      const solved = await seed({ statusId: S_SOLVED, statusCategory: 'SOLVED' });
      const open = await seed({ statusId: S_OPEN, statusCategory: 'OPEN' });
      const fresh = await seed({});
      expect(await walk({ sort: 'status', productId: PRODUCT })).toEqual([fresh, open, solved]);
      expect(await walk({ sort: 'status', direction: 'desc', productId: PRODUCT })).toEqual([solved, open, fresh]);
    });

    it('orders by assignee by name without telling case or accents apart, nobody last in both directions', async () => {
      const [ada, grace, zoe, nobody] = [await seed({ assigneeId: ADA }), await seed({ assigneeId: GRACE }), await seed({ assigneeId: ZOE }), await seed({})];
      expect(await walk({ sort: 'assignee' })).toEqual([ada, zoe, grace, nobody]); // Ada, Álvaro Zoe, grace
      expect(await walk({ sort: 'assignee', direction: 'desc' })).toEqual([grace, zoe, ada, nobody]);
    });

    it('orders by last message and by a custom field of the product', async () => {
      const [old, recent] = [await seed({ lastMessageAt: new Date(T0 + 5 * 60_000), customFields: [{ fieldId: FIELD, key: 'priority_level', type: 'SELECT', fill: 'MANUAL', value: 'high', label: 'Alto' }] }), await seed({ lastMessageAt: new Date(T0 + 50 * 60_000), customFields: [{ fieldId: FIELD, key: 'priority_level', type: 'SELECT', fill: 'MANUAL', value: 'low', label: 'Bajo' }] })];
      expect(await walk({ sort: 'lastMessage', direction: 'desc' })).toEqual([recent, old]);
      expect(await walk({ sort: 'customField', productId: PRODUCT, sortCustomFieldId: FIELD })).toEqual([recent, old]); // low, then high: the place in the field's list
      expect(await walk({ sort: 'customField', productId: PRODUCT, sortCustomFieldId: FIELD, direction: 'desc' })).toEqual([old, recent]);
      const cursor = decodeColumnCursor(expectOk(await run({ sort: 'customField', productId: PRODUCT, sortCustomFieldId: FIELD, limit: 1 })).nextCursor as string).unwrap();
      expect(cursor).toEqual({ sort: 'customField', direction: 'asc', fieldId: FIELD, id: recent });
    });

    it('asks the store the category of a subject order also by the ids of its statuses (the collation blunts the text condition)', async () => {
      await seed({ subject: 'x' });
      const spy = vi.spyOn(reader, 'page');
      expectOk(await run({ sort: 'subject', statusCategories: ['NEW'], productId: PRODUCT }));
      expect(spy.mock.calls[0]?.[0].statusIds).toEqual([S_NEW]);
      expect(spy.mock.calls[0]?.[0].statusCategories).toEqual(['NEW']);
    });
  });

  describe('the cursor never lets anybody learn what they may not see (golden rules 3, 7, 9)', () => {
    it('refuses a cursor of another order or direction', async () => {
      await seed({ subject: 'a' });
      await seed({ subject: 'b' });
      const cursor = expectOk(await run({ sort: 'subject', limit: 1 })).nextCursor as string;
      for (const other of [{ sort: 'lastMessage' }, { sort: 'subject', direction: 'desc' }, { sort: 'newest' }]) expect(expectErr(await run({ ...other, cursor }), InvalidTicketQueryError).field).toBe('cursor');
    });

    it('reads the last row again within the scope: the id of a ticket of a product the agent does not see is a 422 and answers nothing of it', async () => {
      await seed({ subject: 'visible' });
      const hidden = await seed({ subject: 'a hidden subject', productId: OTHER_PRODUCT });
      const forged = Buffer.from(JSON.stringify(['c', 'subject', 'asc', null, hidden])).toString('base64url');
      const error = expectErr(await run({ sort: 'subject', cursor: forged }), InvalidTicketQueryError);
      expect(error.field).toBe('cursor');
      expect(JSON.stringify(error)).not.toContain('hidden subject');
    });

    it('a last row that is not there any more is a 422 too', async () => {
      const forged = Buffer.from(JSON.stringify(['c', 'subject', 'asc', null, '00000000-0000-7000-8000-0000000000f0'])).toString('base64url');
      expect(expectErr(await run({ sort: 'subject', cursor: forged }), InvalidTicketQueryError).field).toBe('cursor');
    });
  });
});
