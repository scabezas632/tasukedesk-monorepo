import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeTriageDirectory } from '../../../../test/fakes/fake-triage-directory.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryTriageQueueReader } from '../../../../test/in-memory/in-memory-triage-queue.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { InvalidTicketQueryError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { TriageNotAllowedError } from '../../domain/triage.errors.js';
import { GetTriageSummary } from '../get-triage-summary.js';
import { GetTriageTicket } from '../get-triage-ticket.js';
import { ListTriageProducts } from '../list-triage-products.js';
import { ListTriageTickets } from '../list-triage-tickets.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { NO_SLA_DUE } from '../../domain/ticket-sla.js';
import { encodeListCursor } from '../ticket-cursor.js';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';

const agent = (options: { teamIds?: readonly string[]; tenantAdmin?: boolean; memberships?: ReadonlyArray<{ productId: string; role: ProductRole }> } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: options.memberships ?? [{ productId: PRODUCT, role: 'AGENT' }],
  teamIds: options.teamIds ?? [TEAM],
});
const member = agent();
const withoutTeam = agent({ teamIds: [] });
const aCustomer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: PRODUCT, companyScope: false };
const theSystem: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

/**
 * Reading the triage queue (ADR-0018 as modified by ADR-0051): every agent of the organization who belongs to at least one team sees the tickets that have no product, whatever
 * the product of the team. An agent in no team sees no ticket (ADR-0017), and the administrator of the organization works triage only as such an agent.
 */
describe('the triage queue (ADR-0018, ADR-0051)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let directory: FakeTriageDirectory;
  let summary: GetTriageSummary;
  let list: ListTriageTickets;
  let view: GetTriageTicket;
  let products: ListTriageProducts;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    directory = new FakeTriageDirectory();
    directory.products = [{ productId: OTHER_PRODUCT, name: 'Ops', prefix: 'OPS' }, { productId: PRODUCT, name: 'iBuilder', prefix: 'IBU' }];
    const access = new TicketAccessPolicy();
    const reader = new InMemoryTriageQueueReader(tickets);
    summary = new GetTriageSummary(reader, access);
    list = new ListTriageTickets(reader, access);
    view = new GetTriageTicket(tickets, messages, access);
    products = new ListTriageProducts(directory, access);
  });
  const store = async (override: Parameters<typeof aTriageTicket>[0] = {}): Promise<string> => {
    const snapshot = aTriageTicket(override);
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };

  describe('who works it (TicketAccessPolicy.canWorkTriage)', () => {
    it.each([
      ['an agent of a help desk', member, true],
      ['an agent of a specialist team of another product', agent({ teamIds: ['00000000-0000-7000-8000-0000000000b9'], memberships: [{ productId: OTHER_PRODUCT, role: 'AGENT' }] }), true],
      ['the administrator of the organization who belongs to a team', agent({ tenantAdmin: true }), true],
      ['a SUPERVISOR in no team', agent({ teamIds: [], memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), false],
      ['the administrator of the organization in no team', agent({ tenantAdmin: true, teamIds: [], memberships: [] }), false],
      ['a customer', aCustomer, false],
      ['the system', theSystem, false],
    ])('%s → %s', (_, actor, expected) => {
      expect(new TicketAccessPolicy().canWorkTriage(actor)).toBe(expected);
    });
  });

  describe('GetTriageSummary', () => {
    it('tells an agent with a team that they work the queue and how many tickets wait', async () => {
      await store();
      await store();
      expect(expectOk(await summary.execute({ actor: member }))).toEqual({ member: true, pending: 2 });
    });

    it('tells an agent in no team that they do not, never how many tickets wait', async () => {
      await store();
      expect(expectOk(await summary.execute({ actor: withoutTeam }))).toEqual({ member: false, pending: null });
    });

    it('refuses an actor that is not an agent', async () => {
      expectErr(await summary.execute({ actor: theSystem }), TriageNotAllowedError);
    });
  });

  describe('ListTriageTickets', () => {
    it('lists the queue in the triage order, a page at a time, with a cursor of its own', async () => {
      const urgent = await store({ minutes: 9, priority: 'URGENT' });
      const oldest = await store({ minutes: 1 });
      const newer = await store({ minutes: 5 });
      await store({ productId: PRODUCT, ownerTeamId: TEAM, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      const first = expectOk(await list.execute({ actor: member, limit: 2 }));
      expect(first.items.map((row) => row.id)).toEqual([urgent, oldest]);
      expect(first.nextCursor).not.toBeNull();
      const second = expectOk(await list.execute({ actor: member, limit: 2, cursor: first.nextCursor as string }));
      expect(second).toEqual({ items: [expect.objectContaining({ id: newer })], nextCursor: null });
    });

    // ADR-0191 §5
    it('shows the figures of a ticket whose data are frozen, and the rest to the privacy officer alone', async () => {
      const [frozen, whole] = [await store({ frozenAt: FROZEN_AT }), await store()];
      const rowFor = async (actor: ActorRef, id: string) => expectOk(await list.execute({ actor })).items.find((row) => row.id === id);
      const row = await rowFor(member, frozen);
      expect(row).toMatchObject({ subject: null, excerpt: '', frozenAt: FROZEN_AT, contentWithheld: true, messageCount: 1 });
      expect(JSON.stringify(row)).not.toContain('Jane');
      expect(await rowFor(officer(member), frozen)).toMatchObject({ subject: 'Which product is this?', contact: { displayName: 'Jane Doe' }, frozenAt: FROZEN_AT });
      expect(await rowFor(member, whole)).not.toHaveProperty('frozenAt');
    });

    it('refuses an agent in no team with TRIAGE_NOT_ALLOWED, the administrator of the organization included', async () => {
      await store();
      expectErr(await list.execute({ actor: withoutTeam }), TriageNotAllowedError);
      expectErr(await list.execute({ actor: agent({ tenantAdmin: true, teamIds: [], memberships: [] }) }), TriageNotAllowedError);
    });

    it('refuses a size out of range and a cursor it did not make', async () => {
      expectErr(await list.execute({ actor: member, limit: 0 }), InvalidTicketQueryError);
      expectErr(await list.execute({ actor: member, limit: 101 }), InvalidTicketQueryError);
      expectErr(await list.execute({ actor: member, cursor: 'garbage' }), InvalidTicketQueryError);
    });

    it('refuses a cursor of another sort of the agents\' list, and one of the triage sort without its rank', async () => {
      const at = new Date('2026-06-01T12:00:00.000Z');
      const id = '00000000-0000-7000-8000-0000000000d1';
      expectErr(await list.execute({ actor: member, cursor: encodeListCursor({ sort: 'newest', createdAt: at, id }) }), InvalidTicketQueryError);
      expectErr(await list.execute({ actor: member, cursor: encodeListCursor({ sort: 'priority', createdAt: at, id, priorityRank: 2 }) }), InvalidTicketQueryError);
      expectErr(await list.execute({ actor: member, cursor: encodeListCursor({ sort: 'triage', createdAt: at, id }) }), InvalidTicketQueryError);
      expectOk(await list.execute({ actor: member, cursor: encodeListCursor({ sort: 'triage', createdAt: at, id, priorityRank: 2, slaDueKey: NO_SLA_DUE }) }));
    });
  });

  describe('GetTriageTicket', () => {
    it('reads a ticket in triage with every message, and no address', async () => {
      const ticketId = await store();
      const message = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: '00000000-0000-7000-8000-0000000000c9', body: 'Hello, which product?' }, contexts.create({ actor: member })));
      expectOk(await messages.save(message));
      const read = expectOk(await view.execute({ actor: member, ticketId: ticketId.toUpperCase() }));
      expect(read).toMatchObject({ id: ticketId, number: expect.stringMatching(/^TRI-/), source: 'EMAIL', discard: null, subject: 'Which product is this?' });
      expect(read.messages).toEqual([expect.objectContaining({ id: message.id, visibility: 'PUBLIC', author: { type: 'CONTACT', id: '00000000-0000-7000-8000-0000000000c9' }, body: 'Hello, which product?' })]);
      expect(JSON.stringify(read)).not.toContain('jane.canary');
    });

    // ADR-0191 §5
    it('shows the figures of one whose data are frozen, and the rest to the privacy officer alone', async () => {
      const ticketId = await store({ frozenAt: FROZEN_AT });
      expectOk(await messages.save(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: '00000000-0000-7000-8000-0000000000c9', body: 'I am Jane' }, contexts.create({ actor: member })))));
      const read = expectOk(await view.execute({ actor: member, ticketId }));
      expect(read).toMatchObject({ id: ticketId, subject: null, originalSubject: null, excerpt: '', messages: [], frozenAt: FROZEN_AT, contentWithheld: true });
      expect(JSON.stringify(read)).not.toContain('Jane');
      expect(expectOk(await view.execute({ actor: officer(member), ticketId }))).toMatchObject({ subject: 'Which product is this?', messages: [{ body: 'I am Jane' }], frozenAt: FROZEN_AT });
    });

    // ADR-0137 §6: the triage team reads a table of the e-mail in columns too, so the view carries where each one stands.
    it('returns where the data tables of each message stand, and none for a message without them', async () => {
      const ticketId = await store();
      const table = 'Código   Nombre\n1001     Ana Pérez';
      const body = `Hola, estos son los datos:\n\n${table}\n\nGracias`;
      const mark = { start: body.indexOf(table), length: table.length };
      const email = { messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], tables: [mark] };
      const tabled = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: '00000000-0000-7000-8000-0000000000c9', body, email }, contexts.create({ actor: member })));
      const plain = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: '00000000-0000-7000-8000-0000000000c9', body: 'Hello' }, contexts.create({ actor: member })));
      expectOk(await messages.save(tabled));
      expectOk(await messages.save(plain));
      const read = expectOk(await view.execute({ actor: member, ticketId }));
      expect(read.messages.find((message) => message.id === tabled.id)?.tables).toEqual([mark]);
      expect(read.messages.find((message) => message.id === plain.id)?.tables).toEqual([]);
    });

    // ADR-0115 §4: the panel names the ticket of the inactive product the e-mail answered; its id only for whoever reads that ticket (ADR-0017).
    it('names the ticket of an inactive product it answers by its number, and by its id only to who reads that ticket', async () => {
      const original = await store({ number: 'IBU-9', productId: PRODUCT, ownerTeamId: TEAM, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      const ticketId = await store({ origin: { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: original } });
      expect(expectOk(await view.execute({ actor: member, ticketId })).origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', number: 'IBU-9', ticketId: original });
      const elsewhere = agent({ teamIds: ['00000000-0000-7000-8000-0000000000b9'], memberships: [{ productId: OTHER_PRODUCT, role: 'AGENT' }] });
      expect(expectOk(await view.execute({ actor: elsewhere, ticketId })).origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', number: 'IBU-9', ticketId: null });
      expect(expectOk(await view.execute({ actor: member, ticketId: await store() }))).not.toHaveProperty('origin');
    });

    it('answers not found to an agent in no team, for a product ticket and for one that does not exist', async () => {
      const ticketId = await store();
      const product = await store({ productId: PRODUCT, ownerTeamId: TEAM, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      expectErr(await view.execute({ actor: withoutTeam, ticketId }), TicketNotFoundError);
      expectErr(await view.execute({ actor: member, ticketId: product }), TicketNotFoundError);
      expectErr(await view.execute({ actor: member, ticketId: 'not-an-id' }), TicketNotFoundError);
    });
  });

  describe('ListTriageProducts', () => {
    it('lists the products a ticket can go to, by name, to who works triage only', async () => {
      expect(expectOk(await products.execute({ actor: member })).map((p) => p.prefix)).toEqual(['IBU', 'OPS']);
      expectErr(await products.execute({ actor: withoutTeam }), TriageNotAllowedError);
    });
  });
});
