import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { TicketOrigin, TicketState } from '../../domain/ticket-vocabulary.js';
import {
  ConversationClosedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  MessageNotAllowedError,
  ProductNotAcceptingTicketsError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
} from '../../domain/ticketing.errors.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_TEAM = '00000000-0000-7000-8000-0000000000b9'; // the level-1 team the product has NOW (ADR-0025)
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const DEFAULT_NEW = '00000000-0000-7000-8000-0000000000c2'; // the default NEW status the product takes tickets in now
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const REOPEN = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MOVED_TO = '00000000-0000-7000-8000-0000000000f7'; // the ticket a moved one became in another product (ADR-0095 section 3)
const SECRET_BODY = 'My card ends in 4242, call me on +56 9 8765 4321, jane@acme.example.com';

const customer = (contactId = JANE): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false });
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };

/**
 * ADR-0035 §2 and §3: what a customer message does on a CLOSED ticket (a follow-up ticket, or the last of the chain of follow-ups) and on a DISCARDED one
 * (nothing is stored, and the customer is not told why). The reopening of a SOLVED ticket (§1) is covered with the other messages (`ticket-messages.spec.ts`).
 */
describe('AddCustomerMessage on a CLOSED or a DISCARDED ticket (ADR-0035 sections 2 and 3)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statuses: FakeStatusDirectory;
  let workflows: FakeWorkflowDirectory;
  let intake: FakeProductIntakeDirectory;
  let numbers: InMemoryTicketNumberSequence;
  let contacts: FakeContactDirectory;
  let logger: FakeAppLogger;
  let addCustomerMessage: AddCustomerMessage;
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let sequence = 0;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    statuses = new FakeStatusDirectory();
    for (const [id, category] of [[NEW_STATUS, StatusCategory.NEW], [DEFAULT_NEW, StatusCategory.NEW], [SOLVED_STATUS, StatusCategory.SOLVED], [CLOSED_STATUS, StatusCategory.CLOSED]] as const) statuses.set(PRODUCT, id, category);
    statuses.setReopen(PRODUCT, REOPEN);
    workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, REOPEN);
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: NEW_TEAM, statusId: DEFAULT_NEW, workflowVersion: 4 });
    numbers = new InMemoryTicketNumberSequence();
    contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    logger = new FakeAppLogger();
    addCustomerMessage = new AddCustomerMessage(
      tickets,
      messages,
      statuses,
      new TicketAccessPolicy(),
      new InMemoryUnitOfWork(),
      new DefaultDomainContextFactory(clock, ids),
      workflows,
      logger,
      { intake, numbers, contacts },
      slaKeeper(),
    );
  });

  const states = {
    NEW: { type: 'PRODUCT', statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 },
    SOLVED: { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 },
    CLOSED: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 },
    DISCARDED: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-05-30T12:00:00.000Z'), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } },
    MOVED: { type: 'DISCARDED', reason: 'MOVED', discardedAt: new Date('2026-05-30T12:00:00.000Z'), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 }, movedToTicketId: MOVED_TO },
  } as const satisfies Record<string, TicketState>;

  /** Stores a ticket of the contact in the state (with the status of that category in the catalog), as the store hands it back; the events of storing it are dropped. */
  const store = async (state: keyof typeof states, override: Partial<TicketSnapshot> & { origin?: TicketOrigin | null } = {}): Promise<Ticket> => {
    sequence += 1;
    const ctx = new DefaultDomainContextFactory(clock, ids).create({ actor: customer() });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 500 + sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW_STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Old Name', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, state: states[state], ...override });
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
    return ticket;
  };
  const write = (actor: ActorRef, ticketId: string, body = 'Still broken', correlationId?: string) =>
    addCustomerMessage.execute({ actor, ticketId, body, ...(correlationId === undefined ? {} : { correlationId }) });
  const snapshot = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const everything = () => tickets.snapshots();
  const nothingWritten = (): void => {
    expect([tickets.outbox, messages.outbox]).toEqual([[], []]);
  };

  describe('a CLOSED ticket with no follow-up yet: the message opens one (section 2)', () => {
    it('opens a ticket of the same product, contact and source, owned by the CURRENT level-1 team, in the default NEW status on the current workflow version', async () => {
      const closed = await store('CLOSED', { source: 'API' });
      const { ticketId } = expectOk(await write(customer(), closed.id, SECRET_BODY, 'corr-4'));
      expect(ticketId).not.toBe(closed.id);
      expect(await snapshot(ticketId)).toMatchObject({
        productId: PRODUCT,
        contactId: JANE,
        source: 'API',
        ownerTeamId: NEW_TEAM, // not the owner of the closed ticket: the help desk the product has now
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: DEFAULT_NEW, statusCategory: 'NEW', workflowVersion: 4 },
        origin: { kind: 'FOLLOW_UP', ticketId: closed.id },
        messageCount: 1,
        priority: 'NORMAL',
        topicId: null,
        externalId: null,
      });
    });

    // ADR-0116 §8, §13 (decided 2026-11-18): like a move, a follow-up keeps the way the case came in, so a group's customer still sees it after its product left the group.
    it('keeps the group, the alias and the label the closed ticket entered through', async () => {
      const entry = { groupId: '00000000-0000-7000-8000-0000000000a5', aliasId: '00000000-0000-7000-8000-0000000000a6', aliasLabel: 'Facturación' };
      const closed = await store('CLOSED', entry);
      const { ticketId } = expectOk(await write(customer(), closed.id));
      expect(await snapshot(ticketId)).toMatchObject(entry);
    });

    it('enters through no group when the closed ticket did not', async () => {
      const closed = await store('CLOSED');
      const { ticketId } = expectOk(await write(customer(), closed.id));
      expect(await snapshot(ticketId)).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
    });

    it('takes a number of its own, the next one of the product', async () => {
      const closed = await store('CLOSED');
      const first = expectOk(await write(customer(), closed.id));
      expect((await snapshot(first.ticketId)).number).toBe('IBU-1');
      expect(await numbers.next('IBU')).toBe(2);
    });

    it('keeps the message as its first message: PUBLIC, written by the contact, in the new ticket and nowhere else', async () => {
      const closed = await store('CLOSED');
      const { ticketId, messageId } = expectOk(await write(customer(), closed.id, SECRET_BODY));
      const [first] = await messages.findByTicket(ticketId);
      expect(first?.toSnapshot()).toMatchObject({ id: messageId, ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: SECRET_BODY, createdAt: clock.now() });
      expect(await messages.findByTicket(closed.id)).toEqual([]);
    });

    // ADR-0039: the first message of a follow-up is set at birth, so its excerpt is too; the closed ticket's subject does not carry over (it is the help desk's to write).
    it('keeps an excerpt of the message that opened it and no subject', async () => {
      const closed = await store('CLOSED');
      const { ticketId } = expectOk(await write(customer(), closed.id, `  Still\n  broken ${'x'.repeat(200)}`));
      expect(await snapshot(ticketId)).toMatchObject({ subject: null, excerpt: `Still broken ${'x'.repeat(127)}` });
    });

    it('takes the snapshot of the contact as the contacts context has it now, not the one the closed ticket kept', async () => {
      const closed = await store('CLOSED');
      const { ticketId } = expectOk(await write(customer(), closed.id));
      expect((await snapshot(ticketId)).contact).toEqual({ displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    });

    it('does not touch the closed ticket: it stays CLOSED, immutable, with its version, counters and events', async () => {
      const closed = await store('CLOSED');
      const before = await snapshot(closed.id);
      expectOk(await write(customer(), closed.id));
      expect(await snapshot(closed.id)).toEqual(before);
    });

    it('announces it with ticket-opened only, by the customer, naming the closed ticket by id: the message is not announced twice', async () => {
      const closed = await store('CLOSED');
      const { ticketId, messageId } = expectOk(await write(customer(), closed.id, SECRET_BODY, 'corr-4'));
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        [
          'ticketing.ticket-opened',
          { type: 'CONTACT', id: JANE },
          'corr-4',
          { ticketId, productId: PRODUCT, ownerTeamId: NEW_TEAM, statusId: DEFAULT_NEW, workflowVersion: 4, priority: 'NORMAL', source: 'WEB', contactId: JANE, topicId: null, messageId, originKind: 'FOLLOW_UP', originTicketId: closed.id, originMessageId: null },
        ],
      ]);
      expect(messages.outbox).toEqual([]);
    });

    it('is refused like OpenTicket when the product takes no tickets any more, writing nothing and spending no number', async () => {
      const closed = await store('CLOSED');
      intake.withdraw(PRODUCT);
      expectErr(await write(customer(), closed.id), ProductNotAcceptingTicketsError);
      nothingWritten();
      expect(everything()).toHaveLength(1);
      expect(await numbers.next('IBU')).toBe(1);
    });

    it('is refused when the message cannot be a message, before a number is spent or anything is written', async () => {
      const closed = await store('CLOSED');
      for (const body of ['', '  \n ', 'x'.repeat(20_001), 'a\u0000b']) expectErr(await write(customer(), closed.id, body), InvalidMessageDataError);
      nothingWritten();
      expect(await numbers.next('IBU')).toBe(1);
    });

    it('is refused when the contact does not exist for the contacts context', async () => {
      const closed = await store('CLOSED');
      const stranger = customer(JOHN);
      const strangersTicket = await store('CLOSED', { contactId: JOHN });
      expect(expectErr(await write(stranger, strangersTicket.id), InvalidTicketDataError).field).toBe('contactId');
      expect(closed.id).not.toBe(strangersTicket.id);
      nothingWritten();
    });
  });

  /** ADR-0191 §5: nobody reads a frozen ticket, so what its person writes there goes on in another one, which is frozen when it ends. */
  describe('a frozen ticket: the message opens a follow-up, as for a CLOSED one', () => {
    const frozenAt = new Date('2026-05-31T12:00:00.000Z');

    it.each(['SOLVED', 'CLOSED', 'NEW'] as const)('opens it from a %s one, which does not change', async (state) => {
      contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null, frozen: true });
      const frozen = await store(state, { frozenAt });
      const before = await snapshot(frozen.id);
      const { ticketId } = expectOk(await write(customer(), frozen.id));
      expect(ticketId).not.toBe(frozen.id);
      expect(await snapshot(ticketId)).toMatchObject({ origin: { kind: 'FOLLOW_UP', ticketId: frozen.id }, excerpt: 'Still broken', freezesAtEnd: true });
      expect((await snapshot(ticketId)).frozenAt).toBeUndefined();
      expect(await snapshot(frozen.id)).toEqual(before);
      expect(expectOk(await write(customer(), frozen.id, 'And this too')).ticketId).toBe(ticketId); // the next one joins it
    });

    it('goes on past a follow-up that is frozen too', async () => {
      const first = await store('CLOSED');
      const second = await store('SOLVED', { frozenAt, origin: { kind: 'FOLLOW_UP', ticketId: first.id } });
      const { ticketId } = expectOk(await write(customer(), first.id));
      expect((await snapshot(ticketId)).origin).toEqual({ kind: 'FOLLOW_UP', ticketId: second.id });
    });

    it('says what a discarded one says', async () => {
      const discarded = await store('DISCARDED', { frozenAt });
      expect(expectErr(await write(customer(), discarded.id), ConversationClosedError)).toBeInstanceOf(ConversationClosedError);
      nothingWritten();
    });
  });

  describe('a CLOSED ticket that already has follow-ups: the message goes to the LAST of the chain (section 2)', () => {
    it('adds it to the follow-up when that one is still open, so that two answers in a row do not open two tickets', async () => {
      const closed = await store('CLOSED');
      const first = expectOk(await write(customer(), closed.id, 'first'));
      const second = expectOk(await write(customer(), closed.id, 'second'));
      expect(second.ticketId).toBe(first.ticketId);
      expect(everything()).toHaveLength(2);
      expect((await messages.findByTicket(first.ticketId)).map((m) => m.toSnapshot().body)).toEqual(['first', 'second']);
      expect(await snapshot(first.ticketId)).toMatchObject({ messageCount: 2, lastMessageAt: clock.now(), origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
    });

    it('announces the message of the follow-up as a customer message, as for any ticket that takes one', async () => {
      const closed = await store('CLOSED');
      const first = expectOk(await write(customer(), closed.id, 'first'));
      tickets.outbox.length = 0;
      messages.outbox.length = 0;
      const { messageId } = expectOk(await write(customer(), closed.id, 'second'));
      expect(messages.outbox.map((e) => [e.type, e.actor, e.payload])).toEqual([
        ['ticketing.customer-message-added', { type: 'CONTACT', id: JANE }, { ticketId: first.ticketId, productId: PRODUCT, messageId, visibility: 'PUBLIC' }],
      ]);
    });

    it('takes a message addressed straight to the follow-up as an ordinary one: nothing new is opened', async () => {
      const closed = await store('CLOSED');
      const { ticketId } = expectOk(await write(customer(), closed.id, 'first'));
      expect(expectOk(await write(customer(), ticketId, 'second')).ticketId).toBe(ticketId);
      expect(everything()).toHaveLength(2);
    });

    it('applies section 1 to a follow-up that is SOLVED: the message is added there and the follow-up is reopened', async () => {
      const closed = await store('CLOSED');
      const followUp = await store('SOLVED', { origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
      const { ticketId, messageId } = expectOk(await write(customer(), closed.id, 'sigue sin andar'));
      expect(ticketId).toBe(followUp.id);
      expect(await snapshot(followUp.id)).toMatchObject({ state: { statusId: REOPEN, statusCategory: 'OPEN' }, messageCount: 2 });
      expect(tickets.outbox.map((e) => [e.type, e.actor, (e.payload as { messageId: string }).messageId])).toEqual([['ticketing.ticket-reopened', { type: 'SYSTEM', id: 'customer-message' }, messageId]]);
      expect(await snapshot(closed.id)).toMatchObject({ state: { statusCategory: 'CLOSED' } });
    });

    it('opens a new follow-up chained off the last one when that one is CLOSED too: its origin is that ticket, not the first', async () => {
      const closed = await store('CLOSED');
      const middle = await store('CLOSED', { origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
      const { ticketId } = expectOk(await write(customer(), closed.id));
      expect(ticketId).not.toBe(middle.id);
      expect((await snapshot(ticketId)).origin).toEqual({ kind: 'FOLLOW_UP', ticketId: middle.id });
    });

    it('walks a longer chain to its end, whichever ticket of it the customer writes on', async () => {
      const a = await store('CLOSED');
      const b = await store('CLOSED', { origin: { kind: 'FOLLOW_UP', ticketId: a.id } });
      const c = await store('CLOSED', { origin: { kind: 'FOLLOW_UP', ticketId: b.id } });
      const d = await store('NEW', { origin: { kind: 'FOLLOW_UP', ticketId: c.id } });
      for (const from of [a, b, c]) expect(expectOk(await write(customer(), from.id)).ticketId).toBe(d.id);
      expect(await snapshot(d.id)).toMatchObject({ messageCount: 4 });
    });

    it('tells the customer the conversation is closed when the last of the chain is DISCARDED, writing nothing', async () => {
      const closed = await store('CLOSED');
      await store('DISCARDED', { origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
      expectErr(await write(customer(), closed.id), ConversationClosedError);
      nothingWritten();
      expect(await messages.findByTicket(closed.id)).toEqual([]);
    });

    it('treats a chain that loops back on itself as a fault, never as a conversation without an end', async () => {
      const a = await store('CLOSED');
      const b = await store('CLOSED', { origin: { kind: 'FOLLOW_UP', ticketId: a.id } });
      const looped = (await tickets.findById(a.id)).unwrap().toSnapshot();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...looped, origin: { kind: 'FOLLOW_UP', ticketId: b.id } })));
      await expect(write(customer(), a.id)).rejects.toThrow(/follow-up chain/);
    });
  });

  // The follow-up of a CLOSED ticket is unique (the store says so), and two messages can arrive at once: the one that loses re-reads the winner and adds its message there.
  describe('two messages at once on a CLOSED ticket (the unique key of the store decides)', () => {
    it('adds the message of the loser to the follow-up of the winner, and opens nothing more', async () => {
      const closed = await store('CLOSED');
      // The winner's follow-up is committed, but the loser read before it was: its first read finds none, it tries to open one and the key refuses it.
      const winner = await store('NEW', { origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
      vi.spyOn(tickets, 'findFollowUpOf').mockImplementationOnce(() => Promise.resolve(None)); // the later reads are the real ones
      vi.spyOn(tickets, 'save').mockImplementationOnce(() => Promise.resolve(Err(new TicketAlreadyExistsError('FOLLOW_UP'))));
      const { ticketId, messageId } = expectOk(await write(customer(), closed.id, 'the loser'));
      expect(ticketId).toBe(winner.id);
      expect((await messages.findByTicket(winner.id)).map((m) => m.id)).toEqual([messageId]);
      expect(await snapshot(winner.id)).toMatchObject({ messageCount: 2 });
      expect(everything()).toHaveLength(2); // the closed ticket and the winner: the loser's ticket was never saved
    });

    it('gives up after a few attempts instead of looping, handing the refusal back', async () => {
      const closed = await store('CLOSED');
      const save = vi.spyOn(tickets, 'save').mockImplementation(() => Promise.resolve(Err(new TicketAlreadyExistsError('FOLLOW_UP'))));
      expect(expectErr(await write(customer(), closed.id), TicketAlreadyExistsError).reason).toBe('FOLLOW_UP');
      expect(save.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it('does not retry a refusal that is not the follow-up key', async () => {
      const closed = await store('CLOSED');
      const save = vi.spyOn(tickets, 'save').mockResolvedValue(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
      expectErr(await write(customer(), closed.id), TicketAlreadyExistsError);
      expect(save.mock.calls).toHaveLength(1);
    });

    it('hands a concurrent modification back as it is, without trying again', async () => {
      const closed = await store('CLOSED');
      const save = vi.spyOn(tickets, 'save').mockResolvedValue(Err(new ConcurrencyError('Ticket', closed.id)));
      expectErr(await write(customer(), closed.id), ConcurrencyError);
      expect(save.mock.calls).toHaveLength(1);
    });
  });

  describe('a DISCARDED ticket does not reopen and says nothing of why (section 3)', () => {
    it('answers that the conversation is closed and stores nothing: no message, no ticket, no event, no number', async () => {
      const discarded = await store('DISCARDED');
      const before = await snapshot(discarded.id);
      expectErr(await write(customer(), discarded.id, SECRET_BODY), ConversationClosedError);
      nothingWritten();
      expect(await snapshot(discarded.id)).toEqual(before);
      expect(await messages.findByTicket(discarded.id)).toEqual([]);
      expect(everything()).toHaveLength(1);
      expect(await numbers.next('IBU')).toBe(1);
    });

    it('does not reveal the discard, its reason or its date in the error, whichever way it is read', async () => {
      const discarded = await store('DISCARDED');
      const error = expectErr(await write(customer(), discarded.id), ConversationClosedError);
      expect([error.code, error.message]).toEqual(['CONVERSATION_CLOSED', 'This conversation can no longer receive messages']);
      expect(JSON.stringify({ ...error, message: error.message })).not.toMatch(/discard|spam|not_support|automated|2026-05-30/i);
    });

    it('names no reason for a discard that is not a move: the Problem carries no member that tells it apart', async () => {
      const discarded = await store('DISCARDED');
      const error = expectErr(await write(customer(), discarded.id), ConversationClosedError);
      expect(error.problemField).toBeUndefined();
    });

    it('is not a restore: the ticket stays discarded', async () => {
      const discarded = await store('DISCARDED');
      expectErr(await write(customer(), discarded.id), ConversationClosedError);
      expect((await snapshot(discarded.id)).state.type).toBe('DISCARDED');
    });
  });

  // ADR-0095 section 7: a ticket moved to another product still takes no message, but the Problem says MOVED (a fixed code, no value): the widget explains
  // that the case went to another support team. It never names the ticket it became, its number or its product.
  describe('a ticket moved to another product (ADR-0095 section 7)', () => {
    it('answers CONVERSATION_CLOSED with the reason MOVED and stores nothing', async () => {
      const moved = await store('MOVED');
      const before = await snapshot(moved.id);
      const error = expectErr(await write(customer(), moved.id, SECRET_BODY), ConversationClosedError);
      expect([error.code, error.problemField]).toEqual(['CONVERSATION_CLOSED', { reason: 'MOVED' }]);
      nothingWritten();
      expect(await snapshot(moved.id)).toEqual(before);
      expect(await messages.findByTicket(moved.id)).toEqual([]);
      expect(await numbers.next('IBU')).toBe(1);
    });

    it('never names the ticket it became', async () => {
      const moved = await store('MOVED');
      const error = expectErr(await write(customer(), moved.id), ConversationClosedError);
      expect(JSON.stringify({ ...error, message: error.message })).not.toContain(MOVED_TO);
    });

    it('answers the same when the chain of follow-ups of a CLOSED ticket ends in a moved one', async () => {
      const closed = await store('CLOSED');
      await store('MOVED', { origin: { kind: 'FOLLOW_UP', ticketId: closed.id } });
      expect(expectErr(await write(customer(), closed.id), ConversationClosedError).problemField).toEqual({ reason: 'MOVED' });
      nothingWritten();
    });
  });

  // ADR-0110 §2: an internal request takes no message through a customer channel, not even from the contact it was opened with: only its interlocutor writes,
  // from the panel. The customer is told it does not exist, like any ticket that is not theirs, and nothing is stored.
  describe('an internal request (ADR-0110 §2): no customer channel writes on it', () => {
    it.each(['NEW', 'SOLVED', 'CLOSED'] as const)('tells the contact it was opened with that a %s internal request does not exist, and writes nothing', async (state) => {
      const internal = await store(state, { source: 'INTERNAL' });
      expectErr(await write(customer(), internal.id), TicketNotFoundError);
      nothingWritten();
      expect(everything()).toHaveLength(1); // no follow-up was opened
    });

    it('refuses an e-mail on an internal request too, and writes nothing', async () => {
      const internal = await store('NEW', { source: 'INTERNAL' });
      const received = await addCustomerMessage.receiveEmail({
        ctx: new DefaultDomainContextFactory(clock, ids).create({ actor: customer() }),
        contactId: JANE,
        ticketId: internal.id,
        body: 'Still broken',
        email: { messageId: 'reply-1@mail.example.com', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] },
        files: { attachmentIds: [], link: () => Promise.resolve() },
      });
      expectErr(received, TicketNotFoundError);
      nothingWritten();
    });
  });

  describe('who may write (golden rules 3 and 9): only the contact who owns the ticket', () => {
    it('tells another contact that the closed ticket does not exist, and writes nothing', async () => {
      const closed = await store('CLOSED');
      expectErr(await write(customer(JOHN), closed.id), TicketNotFoundError);
      nothingWritten();
    });

    it('refuses an agent, who sees the ticket: the public voice of an agent is ReplyToCustomer', async () => {
      const closed = await store('CLOSED');
      expectErr(await write(agent, closed.id), MessageNotAllowedError);
      nothingWritten();
    });
  });

  describe('personal data (golden rule 7)', () => {
    it('puts neither the body, the address nor the name in an event or in a refusal', async () => {
      const closed = await store('CLOSED');
      expectOk(await write(customer(), closed.id, SECRET_BODY));
      intake.withdraw(PRODUCT);
      const refused = expectErr(await write(customer(), (await store('CLOSED')).id, SECRET_BODY), ProductNotAcceptingTicketsError);
      const text = JSON.stringify([tickets.outbox, messages.outbox, refused.message, logger.warnings]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY, 'Jane Doe', 'Jane Old Name']) expect(text).not.toContain(secret);
    });
  });
});
