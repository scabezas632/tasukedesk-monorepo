import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidMessageDataError, MessageNotAllowedError, NoteNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { AddInternalNote } from '../add-internal-note.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_BODY = 'My card ends in 4242, call me on +56 9 8765 4321, jane@acme.example.com';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; platformAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  agentId,
  platformAdmin: options.platformAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', contactId, productId, companyScope: false });
const system: ActorRef = { type: 'SYSTEM', reason: 'scheduler' };
const service: ActorRef = { type: 'SERVICE', productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] };

describe('the messages of a ticket: AddCustomerMessage and AddInternalNote (docs/03, docs/04)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statuses: FakeStatusDirectory;
  let addCustomerMessage: AddCustomerMessage;
  let addInternalNote: AddInternalNote;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.NEW);
    const uow = new InMemoryUnitOfWork();
    addCustomerMessage = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), uow, contexts);
    addInternalNote = new AddInternalNote(tickets, messages, statuses, new TicketAccessPolicy(), uow, contexts);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
        },
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
  });

  const snapshot = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const nothingWritten = async (): Promise<void> => {
    expect(messages.outbox).toEqual([]);
    expect(await messages.findByTicket(ticketId)).toEqual([]);
    expect(tickets.outbox).toEqual([]);
    expect((await snapshot()).version).toBe(1);
  };

  describe('AddCustomerMessage (the contact who owns the ticket, on their own ticket)', () => {
    it('adds a PUBLIC message written by the contact, counts it and moves lastMessageAt, announcing it once', async () => {
      clock.advance({ minutes: 7 });
      const { messageId } = expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY, correlationId: 'corr-9' }));
      const [stored] = await messages.findByTicket(ticketId);
      expect(stored?.toSnapshot()).toMatchObject({ id: messageId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: SECRET_BODY, createdAt: clock.now() });
      expect(await snapshot()).toMatchObject({ version: 2, messageCount: 2, lastMessageAt: clock.now(), assigneeId: null });
      expect(messages.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['ticketing.customer-message-added', { type: 'CONTACT', id: JANE }, 'corr-9', { ticketId, productId: PRODUCT, messageId, visibility: 'PUBLIC' }],
      ]);
      expect(tickets.outbox).toEqual([]); // the counters change; the message is what is announced
    });

    it('finds the ticket whatever the letter case of its id', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId: ticketId.toUpperCase(), body: 'hola' }));
    });

    // A SOLVED ticket takes the message and stays SOLVED: moving it back to work is a transition (the workflow is evaluated in the next slice).
    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED])(
      'takes a message on a ticket of category %s and does not move it',
      async (category) => {
        statuses.set(PRODUCT, STATUS, category);
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect((await snapshot()).state).toEqual({ type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }); // a message moves nothing: the status and its category stay
      },
    );

    it('refuses a message on a CLOSED ticket (a follow-up ticket is not built yet), writing nothing', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }), TicketNotModifiableError).reason).toBe('CLOSED');
      await nothingWritten();
    });

    it.each([
      ['another contact', customer(JOHN)],
      ['the same contact in another product (the token of one product opens nothing of another)', customer(JANE, OTHER_PRODUCT)],
      ['a service, even with tickets:read', service],
      ['the system', system],
      ['an agent of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { platformAdmin: true })],
      ['an agent of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
    ])('tells %s that the ticket does not exist, so nobody learns which tickets there are', async (_, actor) => {
      expectErr(await addCustomerMessage.execute({ actor, ticketId, body: 'hola' }), TicketNotFoundError);
      await nothingWritten();
    });

    it('tells an agent that sees the ticket that a customer message is the customer\'s to write: golden rule 1 keeps every public voice of the agent in ReplyToCustomer', async () => {
      expectErr(await addCustomerMessage.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'hola' }), MessageNotAllowedError);
      expectErr(await addCustomerMessage.execute({ actor: agent(GRACE, 'PRODUCT_ADMIN', []), ticketId, body: 'hola' }), MessageNotAllowedError);
      await nothingWritten();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1']])('does not find %s', async (_, id) => {
      expect(expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId: id, body: 'hola' }), TicketNotFoundError).message).not.toContain(id); // what the caller typed is not repeated: it can be an address
    });

    it.each([['an empty body', ''], ['a body of blanks', '  \n '], ['a body over the maximum', 'x'.repeat(20_001)], ['a NUL character', 'a\u0000b']])('refuses %s, writing nothing', async (_, body) => {
      expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body }), InvalidMessageDataError);
      await nothingWritten();
    });

    it('hands a concurrent modification of the ticket back, and writes no message', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }), ConcurrencyError);
      expect(await messages.findByTicket(ticketId)).toEqual([]);
    });

    it('never puts the body, the address or the name in an event or in an error', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY }));
      const refused = expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: `${SECRET_BODY}\u0000` }), InvalidMessageDataError);
      const text = JSON.stringify([messages.outbox, tickets.outbox, refused.message]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY, 'Jane Doe']) expect(text).not.toContain(secret);
    });
  });

  describe('AddInternalNote (an agent that sees the ticket)', () => {
    it.each([
      ['an AGENT of the owner team', agent(ADA, 'AGENT', [TEAM])],
      ['a SUPERVISOR outside the owner team (they see every team of the product)', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ])('lets %s add an INTERNAL note, counted and announced as a note', async (_, actor) => {
      clock.advance({ minutes: 3 });
      const { messageId } = expectOk(await addInternalNote.execute({ actor, ticketId, body: SECRET_BODY, correlationId: 'corr-3' }));
      const [stored] = await messages.findByTicket(ticketId);
      expect(stored?.toSnapshot()).toMatchObject({ id: messageId, visibility: 'INTERNAL', author: { type: 'AGENT', id: (actor as { agentId: string }).agentId }, body: SECRET_BODY, createdAt: clock.now() });
      expect(await snapshot()).toMatchObject({ version: 2, messageCount: 2, lastMessageAt: clock.now() });
      expect(messages.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([['ticketing.internal-note-added', 'corr-3', { ticketId, productId: PRODUCT, messageId, visibility: 'INTERNAL' }]]);
    });

    // Golden rule 2: what the customer reads is asked for as PUBLIC and the note is never in it.
    it('is never part of what the customer reads', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'visible to everybody' }));
      expectOk(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'internal only' }));
      expect((await messages.findByTicket(ticketId, { visibility: 'PUBLIC' })).map((m) => m.toSnapshot().body)).toEqual(['visible to everybody']);
    });

    it.each([
      ['an AGENT of a specialist team: they work on escalations, not on the ticket', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { platformAdmin: true })],
      ['an AGENT of another product, even in a team with the same id', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service', service],
      ['the system', system],
      ['a contact that does not own the ticket', customer(JOHN)],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await addInternalNote.execute({ actor, ticketId, body: 'x' }), TicketNotFoundError);
      await nothingWritten();
    });

    it('tells the contact who owns the ticket that notes are not theirs: they know it exists, so this is a refusal, not "not found"', async () => {
      expectErr(await addInternalNote.execute({ actor: customer(), ticketId, body: 'x' }), NoteNotAllowedError);
      await nothingWritten();
    });

    it('refuses a note on a CLOSED ticket (it is immutable), writing nothing', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'x' }), TicketNotModifiableError).reason).toBe('CLOSED');
      await nothingWritten();
    });

    it.each([['an empty body', ''], ['a body of blanks', ' '], ['a body over the maximum', 'x'.repeat(20_001)]])('refuses %s, writing nothing', async (_, body) => {
      expectErr(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body }), InvalidMessageDataError);
      await nothingWritten();
    });

    it('does not find an unknown ticket or an id that is not a UUID', async () => {
      expectErr(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: '00000000-0000-7000-8000-0000000000ff', body: 'x' }), TicketNotFoundError);
      expectErr(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: 'IBU-1', body: 'x' }), TicketNotFoundError);
    });

    it('never puts the body in an event or in an error', async () => {
      expectOk(await addInternalNote.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: SECRET_BODY }));
      const text = JSON.stringify([messages.outbox, tickets.outbox]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY]) expect(text).not.toContain(secret);
    });
  });
});
