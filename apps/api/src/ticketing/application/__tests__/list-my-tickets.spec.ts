import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { ListMyTickets } from '../list-my-tickets.js';
import type { ListMyTicketsQuery } from '../list-my-tickets.js';
import { decodeTicketCursor, encodeTicketCursor } from '../ticket-cursor.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const ESCALATED = '00000000-0000-7000-8000-0000000000c5';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000cd';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const jane = (override: Partial<Extract<ActorRef, { type: 'CONTACT' }>> = {}): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false, ...override });

// ADR-0035 section 6: "mis tickets". The customer lists their own tickets, in the product of their token, with the pagination of the agents' list and the facts of their
// view of a ticket without the messages: no status (conflict C14), assignee, team, counter or last activity. The scope is in the QUERY, and it is the actor's.
describe('ListMyTickets (ADR-0035 section 6: a customer lists their own tickets)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let list: ListMyTickets;
  let statuses: FakeStatusDirectory;
  let groups: InMemoryGroupMembershipDirectory;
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
  const run = (actor: ActorRef, query: Omit<ListMyTicketsQuery, 'actor'> = {}) => list.execute({ actor, ...query });

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    statuses = new FakeStatusDirectory();
    statuses.setEscalationStatuses(PRODUCT, [ESCALATED]);
    groups = new InMemoryGroupMembershipDirectory();
    list = new ListMyTickets(reader, statuses, groups);
  });

  it('answers them newest first as the customer reads a ticket (id, number, when it was opened) and where it came from', async () => {
    const [older, newer] = [await seed({ minutes: 1 }), await seed({ minutes: 2, origin: { kind: 'FOLLOW_UP', ticketId: '00000000-0000-7000-8000-0000000000a1' } })];
    const page = expectOk(await run(jane()));
    expect(page.items.map((i) => i.id)).toEqual([newer, older]);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toEqual({
      id: newer,
      number: expect.stringMatching(/^IBU-\d+$/),
      createdAt: new Date(T0 + 120_000),
      origin: { kind: 'FOLLOW_UP', ticketId: '00000000-0000-7000-8000-0000000000a1' },
      subject: 'My invoice is wrong', // no original subject: the excerpt of the first message (ADR-0043)
      statusCategory: 'NEW',
    });
    expect(page.items[1]).toMatchObject({ origin: null });
    expect(JSON.stringify(page)).not.toMatch(/jane@acme|Jane|statusId|assigneeId|ownerTeamId|messageCount|lastMessageAt|originalSubject|excerpt/);
  });

  // ADR-0115 §4: the link of a triage ticket to the ticket of an inactive product it answered is the agents' alone, also once it is classified into this product.
  it('tells the customer no origin for a ticket opened by a reply to a ticket of an inactive product', async () => {
    await seed({ minutes: 1, origin: { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: '00000000-0000-7000-8000-0000000000a1' } });
    expect(expectOk(await run(jane())).items.map((item) => item.origin)).toEqual([null]);
  });

  it('reads each ticket by the subject it was opened with, never the help desk\'s rewrite, and by the category of its status', async () => {
    const opened = await seed({ minutes: 1, originalSubject: 'No puedo entrar', subject: 'Acceso: SSO caído', state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 1 } });
    const [item] = expectOk(await run(jane())).items;
    expect(item).toMatchObject({ id: opened, subject: 'No puedo entrar', statusCategory: 'WAITING_CUSTOMER' });
    expect(JSON.stringify(item)).not.toContain('SSO');
  });

  // ADR-0107 §15: «Resuelta el 24 oct». The date goes with the SOLVED label only: a ticket the customer reads otherwise carries none.
  it('carries when a SOLVED ticket was solved, and no date on a ticket the customer does not read as SOLVED', async () => {
    const solvedAt = new Date(T0 + 30 * 60_000);
    const solved = await seed({ minutes: 1, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 1 }, solvedAt });
    const masked = await seed({ minutes: 2, state: { type: 'PRODUCT', statusId: ESCALATED, statusCategory: 'SOLVED', workflowVersion: 1 }, solvedAt });
    const open = await seed({ minutes: 3, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 1 } });
    const byId = new Map(expectOk(await run(jane())).items.map((item) => [item.id, item]));
    expect(byId.get(solved)).toMatchObject({ statusCategory: 'SOLVED', solvedAt });
    expect(byId.get(masked)).toMatchObject({ statusCategory: 'OPEN' });
    expect(byId.get(masked)).not.toHaveProperty('solvedAt');
    expect(byId.get(open)).not.toHaveProperty('solvedAt');
  });

  // ADR-0053 §7: an escalated ticket reads «En curso» for its customer: the statuses only the escalations move it into, by role, never by name.
  it('reads OPEN for a ticket in a status only the escalations move it into, and the real category of any other ON_HOLD status', async () => {
    const escalated = await seed({ minutes: 1, state: { type: 'PRODUCT', statusId: ESCALATED, statusCategory: 'ON_HOLD', workflowVersion: 1 } });
    const paused = await seed({ minutes: 2, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'ON_HOLD', workflowVersion: 1 } });
    const items = expectOk(await run(jane())).items;
    expect(items.map((item) => [item.id, item.statusCategory])).toEqual([[paused, 'ON_HOLD'], [escalated, 'OPEN']]);
    expect(JSON.stringify(items)).not.toContain('statusId');
  });

  it('only the tickets of that contact in that product: another customer\'s, and their own in another product, are never read', async () => {
    const [own] = [await seed(), await seed({ contactId: OTHER_CONTACT }), await seed({ productId: OTHER_PRODUCT })];
    expect(expectOk(await run(jane())).items.map((i) => i.id)).toEqual([own]);
    expect(expectOk(await run(jane({ productId: OTHER_PRODUCT }))).items).toHaveLength(1);
    expect(expectOk(await run(jane({ contactId: OTHER_CONTACT }))).items).toHaveLength(1);
  });

  it('does not widen the list for a company scope: it is the customer\'s own tickets until the scope is defined', async () => {
    const own = await seed();
    await seed({ contactId: OTHER_CONTACT });
    expect(expectOk(await run(jane({ companyScope: true }))).items.map((i) => i.id)).toEqual([own]);
  });

  it('asks the store for the contact and the product of the actor, one ticket more than a page, and for nothing the customer typed', async () => {
    const asked = vi.spyOn(reader, 'pageOfContact');
    await run(jane(), { limit: 10 });
    expect(asked.mock.calls[0]?.[0]).toEqual({ contactId: JANE, productId: PRODUCT, limit: 11 });
  });

  it('pages like the agents\' list: 25 by default, a cursor to the rest, none on the last page, and every ticket once', async () => {
    for (let i = 0; i < 27; i += 1) await seed({ minutes: i });
    const first = expectOk(await run(jane()));
    expect(first.items).toHaveLength(25);
    expect(first.nextCursor).not.toBeNull();
    const second = expectOk(await run(jane(), { cursor: first.nextCursor as string }));
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(27);
    const last = first.items[24]!;
    expect(decodeTicketCursor(first.nextCursor as string).unwrap()).toEqual({ createdAt: last.createdAt, id: last.id });
  });

  it.each([[0], [101], [1.5], [Number.NaN]])('refuses a limit of %s, and a cursor that is not one the API made, reading nothing', async (limit) => {
    const asked = vi.spyOn(reader, 'pageOfContact');
    expect(expectErr(await run(jane(), { limit }), InvalidTicketQueryError).field).toBe('limit');
    expect(expectErr(await run(jane(), { cursor: 'not a cursor' }), InvalidTicketQueryError).field).toBe('cursor');
    expect(asked).not.toHaveBeenCalled();
  });

  // ADR-0118 §10: the system context is the agents'; «Mis consultas» never carries it (golden rule 7).
  it('carries nothing of the system context a ticket was opened with', async () => {
    await seed({ systemContext: { sourcePage: { url: 'https://app.example.com/obras/12', title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' } });
    const page = expectOk(await run(jane()));
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).not.toHaveProperty('systemContext');
    for (const value of ['app.example.com', 'Planos', 'Chrome 131', 'es-CL', '0.11.0']) expect(JSON.stringify(page)).not.toContain(value);
  });

  it('does not let a cursor of one\'s own widen what the customer sees', async () => {
    await seed({ contactId: OTHER_CONTACT });
    const own = await seed();
    const farFuture = encodeTicketCursor({ createdAt: new Date(T0 + 365 * 86_400_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff' });
    expect(expectOk(await run(jane(), { cursor: farFuture })).items.map((i) => i.id)).toEqual([own]);
  });

  // Golden rule 9: the policy is in the use case. The guard of the route lets in a customer only, and this is the second wall: nobody else has "my tickets".
  it.each<[string, ActorRef]>([
    ['an agent', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [TEAM] }],
    ['a service, even with tickets:read', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:read'] }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
  ])('refuses %s: "my tickets" are a customer\'s, and nothing is read', async (_, actor) => {
    await seed();
    const asked = vi.spyOn(reader, 'pageOfContact');
    expectErr(await run(actor), TicketListNotAllowedError);
    expect(asked).not.toHaveBeenCalled();
  });

  // ADR-0116 §9: «Mis consultas» of a group's widget: the contact's tickets of every product that is a member of the group when the list is read, plus the ones that
  // entered through the group even after their product left it, with the label of the alias they chose; never the product of a ticket.
  describe('a customer of a group (ADR-0116 §9)', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const OTHER_GROUP = '00000000-0000-7000-8000-0000000000f2';
    const ALIAS = '00000000-0000-7000-8000-0000000000f3';
    const THIRD_PRODUCT = '00000000-0000-7000-8000-0000000000dd';
    const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, groupId: GROUP, companyScope: false };
    const through = (groupId: string, productId: string, minutes: number) => seed({ minutes, productId, groupId, aliasId: ALIAS, aliasLabel: 'Algo no funciona' });

    it('lists their tickets of every member product and the ones that entered through the group, newest first, with the alias label and never the product', async () => {
      groups.add(GROUP, PRODUCT, OTHER_PRODUCT);
      const ofMember = await seed({ minutes: 1 });
      const ofOtherMember = await seed({ minutes: 2, productId: OTHER_PRODUCT });
      const entered = await through(GROUP, THIRD_PRODUCT, 3); // its product is not (or no longer) a member
      await seed({ minutes: 4, productId: THIRD_PRODUCT }); // a product outside the group, not through it
      await through(OTHER_GROUP, THIRD_PRODUCT, 5); // another group's way in, in a product outside this group
      await seed({ minutes: 6, contactId: OTHER_CONTACT }); // another customer's
      const page = expectOk(await run(ofGroup));
      expect(page.items.map((item) => item.id)).toEqual([entered, ofOtherMember, ofMember]);
      expect(page.items[0]).toMatchObject({ aliasLabel: 'Algo no funciona' });
      expect(page.items[1]).not.toHaveProperty('aliasLabel');
      expect(JSON.stringify(page)).not.toMatch(new RegExp(`${PRODUCT}|${OTHER_PRODUCT}|${THIRD_PRODUCT}|productId|groupId|aliasId`));
    });

    it('reads the members when it lists: a product that left the group takes away its tickets, except the ones that entered through the group', async () => {
      groups.add(GROUP, PRODUCT);
      const before = await seed({ minutes: 1 });
      const entered = await through(GROUP, PRODUCT, 2);
      expect(expectOk(await run(ofGroup)).items.map((item) => item.id)).toEqual([entered, before]);
      groups.remove(GROUP, PRODUCT);
      expect(expectOk(await run(ofGroup)).items.map((item) => item.id)).toEqual([entered]);
    });

    it('reads OPEN for a ticket in a status only the escalations move it into, by the escalation statuses of its own product', async () => {
      groups.add(GROUP, PRODUCT, OTHER_PRODUCT);
      statuses.setEscalationStatuses(OTHER_PRODUCT, [STATUS]);
      await seed({ minutes: 1, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'ON_HOLD', workflowVersion: 1 } });
      await seed({ minutes: 2, productId: OTHER_PRODUCT, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'ON_HOLD', workflowVersion: 1 } });
      expect(expectOk(await run(ofGroup)).items.map((item) => item.statusCategory)).toEqual(['OPEN', 'ON_HOLD']);
    });

    it('asks the store for the contact, the group and its members, and pages like a product customer\'s list', async () => {
      groups.add(GROUP, PRODUCT);
      const asked = vi.spyOn(reader, 'pageOfContact');
      for (let minutes = 1; minutes <= 3; minutes += 1) await seed({ minutes });
      const first = expectOk(await run(ofGroup, { limit: 2 }));
      expect(asked.mock.calls[0]?.[0]).toEqual({ contactId: JANE, groupId: GROUP, memberProductIds: [PRODUCT], limit: 3 });
      expect(first.items).toHaveLength(2);
      expect(expectOk(await run(ofGroup, { limit: 2, cursor: first.nextCursor as string })).items).toHaveLength(1);
    });

    it('lists only the tickets that entered through the group when it has no members', async () => {
      await seed({ minutes: 1 });
      const entered = await through(GROUP, PRODUCT, 2);
      expect(expectOk(await run(ofGroup)).items.map((item) => item.id)).toEqual([entered]);
    });
  });
});
