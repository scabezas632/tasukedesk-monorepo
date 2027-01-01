import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import { NO_TEXT } from '../receive-email.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InvalidTicketDataError,
  MessageNotFoundError,
  MessageNotSplittableError,
  ProductNotAcceptingTicketsError,
  SplitNotAllowedError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../../domain/ticketing.errors.js';
import { SplitTicket } from '../split-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const NEW_TEAM = '00000000-0000-7000-8000-0000000000b9'; // the level-1 team the product has NOW (ADR-0025)
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const DEFAULT_NEW = '00000000-0000-7000-8000-0000000000c2';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_BODY = 'Also, I cannot log in. My card ends in 4242, call me on +56 9 8765 4321, jane@acme.example.com';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** ADR-0035 section 5: an agent who may add an internal note splits one PUBLIC customer message of a ticket into a new ticket, once. */
describe('SplitTicket (ADR-0035 section 5: a new ticket from one public customer message; the original is untouched)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let intake: FakeProductIntakeDirectory;
  let numbers: InMemoryTicketNumberSequence;
  let contacts: FakeContactDirectory;
  let split: SplitTicket;
  let slaTerms: FakeSlaTermsDirectory;
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let contexts: DefaultDomainContextFactory;
  let ticketId: string;
  let question: Message; // the first message of the ticket: PUBLIC, the customer's
  let note: Message; // an internal note
  let second: Message; // a later PUBLIC message of the customer: the one that is a new problem

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: NEW_TEAM, statusId: DEFAULT_NEW, workflowVersion: 4 });
    numbers = new InMemoryTicketNumberSequence();
    contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    slaTerms = new FakeSlaTermsDirectory();
    split = new SplitTicket(tickets, messages, new TicketAccessPolicy(), intake, numbers, contacts, new InMemoryUnitOfWork(), contexts, slaKeeper(slaTerms));

    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ids.next();
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 700)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Old Name', email: 'jane@acme.example.com', companyId: null },
          firstMessageId,
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    ticketId = opened.id;
    expectOk(await tickets.save(opened));
    question = expectOk(Message.openingMessage({ id: firstMessageId, ticketId, contactId: JANE, body: 'My invoice is wrong' }, ctx));
    clock.advance({ minutes: 5 });
    note = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Looks like a duplicated charge' }, contexts.create({ actor: ada })));
    clock.advance({ minutes: 5 });
    second = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: SECRET_BODY }, contexts.create({ actor: customer })));
    for (const message of [question, note, second]) expectOk(await messages.save(message));
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
  });

  const run = (actor: ActorRef, messageId = second.id, id = ticketId, correlationId?: string) => split.execute({ actor, ticketId: id, messageId, ...(correlationId === undefined ? {} : { correlationId }) });
  const snapshot = async (id: string) => (await tickets.findById(id)).unwrap().toSnapshot();
  const putOriginal = async (override: Partial<TicketSnapshot>): Promise<void> => {
    const stored = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored, ...override })));
    tickets.outbox.length = 0;
  };
  const nothingWritten = (): void => expect([tickets.outbox, messages.outbox]).toEqual([[], []]);

  describe('what it makes', () => {
    describe('with the markers of the original\'s files (decision D1, ADR-0072 §8)', () => {
      const FILE = '00000000-0000-7000-8000-0000000000f1';
      const EARLIER = '00000000-0000-7000-8000-0000000000f2';
      const mail = async (body: string, markers: ReadonlyArray<{ text: string; attachmentId: string }>, attachmentIds: readonly string[]): Promise<Message> => {
        const inlineImages = markers.map(({ text, attachmentId }) => ({ start: body.indexOf(text), length: text.length, attachmentId }));
        const email = { messageId: `${ids.next()}@mail.example.org`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages };
        const message = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body, attachmentIds, email }, contexts.create({ actor: customer })));
        expectOk(await messages.save(message));
        return message;
      };
      const copyOf = async (created: string) => (await messages.findByTicket(created))[0]?.toSnapshot();
      // ADR-0105 §4: an imported comment whose inline images stayed in place is a stored MARKDOWN body of the contact, which a customer message factory never writes.
      const storedMarkdown = async (body: string, attachmentIds: readonly string[]): Promise<Message> => {
        const base = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'x', attachmentIds }, contexts.create({ actor: customer })));
        const message = Message.fromSnapshot({ ...base.toSnapshot(), bodyFormat: 'MARKDOWN', body });
        expectOk(await messages.save(message));
        return message;
      };

      it('leaves the marker out of the copy and its excerpt: the copy carries no file, so nothing would take that name out when the file expires', async () => {
        const message = await mail('Se me cayó\n[image: contrato-juan.png]\nGracias', [{ text: '[image: contrato-juan.png]', attachmentId: FILE }], [FILE]);

        const { ticketId: created } = expectOk(await run(ada, message.id));

        expect(await copyOf(created)).toMatchObject({ body: 'Se me cayó\nGracias', attachmentIds: [] });
        expect((await snapshot(created)).excerpt).toBe('Se me cayó Gracias');
        expect((await messages.findById(message.id)).unwrap().toSnapshot().body).toContain('contrato-juan');
      });

      it('leaves out the label of an earlier message of the thread that the split one quotes', async () => {
        await mail('[image: Foto de Juan]', [{ text: '[image: Foto de Juan]', attachmentId: EARLIER }], [EARLIER]);
        const later = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Otra cosa\n> [image: Foto de Juan]\n> [image: logo remoto]' }, contexts.create({ actor: customer })));
        expectOk(await messages.save(later));

        const { ticketId: created } = expectOk(await run(ada, later.id));

        expect((await copyOf(created))?.body).toBe('Otra cosa\n> [image: logo remoto]');
      });

      // A contact's imported comment may be split.
      it('copies a MARKDOWN message of the customer as plain text: no escapes, no image or file of the original, and no file with the copy', async () => {
        const imported = await storedMarkdown(`Me sale este error \\*grave\\*:\n\n![captura.png](attachment:${FILE})\n\nVer [factura.pdf](attachment:${EARLIER})\n\nGracias`, [FILE, EARLIER]);

        const { ticketId: created } = expectOk(await run(ada, imported.id));

        expect(await copyOf(created)).toMatchObject({ bodyFormat: 'PLAIN', body: 'Me sale este error *grave*:\n\nVer\n\nGracias', attachmentIds: [] });
        expect(JSON.stringify(await copyOf(created))).not.toMatch(/attachment:|captura|factura/);
        expect((await snapshot(created)).excerpt).toBe('Me sale este error *grave*: Ver Gracias');
      });

      it('reads «(sin texto)» when the marker was all the message said: a copy without files needs a body', async () => {
        const message = await mail('[image: contrato-juan.png]', [{ text: '[image: contrato-juan.png]', attachmentId: FILE }], [FILE]);

        const { ticketId: created } = expectOk(await run(ada, message.id));

        expect((await copyOf(created))?.body).toBe(NO_TEXT);
        expect((await snapshot(created)).excerpt).toBe(NO_TEXT);
      });

      it('reads «(sin texto)» when a MARKDOWN message only showed an image, as a PLAIN one that only said its marker', async () => {
        const imported = await storedMarkdown(`![captura.png](attachment:${FILE})`, [FILE]);

        const { ticketId: created } = expectOk(await run(ada, imported.id));

        expect(await copyOf(created)).toMatchObject({ bodyFormat: 'PLAIN', body: NO_TEXT, attachmentIds: [] });
        expect((await snapshot(created)).excerpt).toBe(NO_TEXT);
      });
    });

    it('opens a ticket of the same product, contact and source, owned by the CURRENT level-1 team, in the default NEW status on the current workflow version', async () => {
      const result = expectOk(await run(ada));
      expect(result.created).toBe(true);
      expect(await snapshot(result.ticketId)).toMatchObject({
        productId: PRODUCT,
        contactId: JANE,
        source: 'API',
        ownerTeamId: NEW_TEAM,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: DEFAULT_NEW, statusCategory: 'NEW', workflowVersion: 4 },
        origin: { kind: 'SPLIT', ticketId, messageId: second.id },
        messageCount: 1,
        priority: 'NORMAL',
      });
    });

    it('takes a number of its own and answers it with the ticket', async () => {
      const result = expectOk(await run(ada));
      expect(result.number).toBe('IBU-1');
      expect((await snapshot(result.ticketId)).number).toBe('IBU-1');
      expect(result.ticketId).not.toBe(ticketId);
    });

    it('copies the body as its first message: PUBLIC, written by the contact, a message of its own, and the message it was copied from stays where it was', async () => {
      const { ticketId: created } = expectOk(await run(ada));
      const [copy] = await messages.findByTicket(created);
      expect(copy?.toSnapshot()).toMatchObject({ ticketId: created, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: SECRET_BODY, createdAt: clock.now() });
      expect(copy?.id).not.toBe(second.id);
      expect((await messages.findByTicket(ticketId)).map((m) => m.id)).toEqual([question.id, note.id, second.id]); // nothing moved out of the original
    });

    // ADR-0039: the new ticket's first message is the one it copies, so its excerpt is that message's; the subject of the original does not follow it.
    it('keeps an excerpt of the message it copies and no subject', async () => {
      const { ticketId: created } = expectOk(await run(ada));
      expect(await snapshot(created)).toMatchObject({ subject: null, excerpt: SECRET_BODY.replace(/\s+/g, ' ').slice(0, 140) });
    });

    it('takes the snapshot of the contact as the contacts context has it now', async () => {
      const { ticketId: created } = expectOk(await run(ada));
      expect((await snapshot(created)).contact).toEqual({ displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    });

    it('leaves the original exactly as it was: its status, version, counters, assignee and messages, and no event', async () => {
      const before = await snapshot(ticketId);
      expectOk(await run(ada));
      expect(await snapshot(ticketId)).toEqual(before);
      expect(tickets.outbox.map((e) => e.aggregateId)).not.toContain(ticketId);
    });

    it('announces it with ticket-opened only, by the agent who split it, naming the ticket and the message by id', async () => {
      const { ticketId: created } = expectOk(await run(ada, second.id, ticketId, 'corr-6'));
      const first = (await messages.findByTicket(created))[0] as Message;
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        [
          'ticketing.ticket-opened',
          { type: 'AGENT', id: ADA },
          'corr-6',
          { ticketId: created, productId: PRODUCT, ownerTeamId: NEW_TEAM, statusId: DEFAULT_NEW, workflowVersion: 4, priority: 'NORMAL', source: 'API', contactId: JANE, topicId: null, messageId: first.id, originKind: 'SPLIT', originTicketId: ticketId, originMessageId: second.id },
        ],
      ]);
      expect(messages.outbox).toEqual([]);
    });

    it('works on a ticket in any state it may be in: SOLVED, and CLOSED (immutable, and still the origin of a split)', async () => {
      await putOriginal({ state: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } });
      expectOk(await run(ada));
      await putOriginal({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } });
      expectOk(await run(ada, question.id));
    });
  });

  describe('idempotent per ticket and message: the second time answers the first ticket', () => {
    it('answers the ticket that was created, writing nothing, spending no number and saying it was not created now', async () => {
      const first = expectOk(await run(ada));
      tickets.outbox.length = 0;
      const again = expectOk(await run(ada));
      expect(again).toEqual({ ticketId: first.ticketId, number: first.number, created: false });
      nothingWritten();
      expect(await numbers.next('IBU')).toBe(2);
      expect(tickets.size).toBe(2);
    });

    it('answers it to another agent who may split too, and for any spelling of the ids', async () => {
      const first = expectOk(await run(ada));
      expect(expectOk(await run(agent(GRACE, 'SUPERVISOR', []), second.id.toUpperCase(), ticketId.toUpperCase())).ticketId).toBe(first.ticketId);
    });

    it('splits another message of the same ticket into another ticket', async () => {
      const first = expectOk(await run(ada, second.id));
      const other = expectOk(await run(ada, question.id));
      expect(other.ticketId).not.toBe(first.ticketId);
      expect(other.created).toBe(true);
    });

    it('answers the ticket even when it has been closed or discarded since', async () => {
      const first = expectOk(await run(ada));
      const created = (await tickets.findById(first.ticketId)).unwrap().toSnapshot();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...created, state: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 4 } })));
      expect(expectOk(await run(ada)).ticketId).toBe(first.ticketId);
    });
  });

  describe('who may (golden rules 3 and 9): whoever may add an internal note to the ticket', () => {
    it.each<[string, ActorRef]>([
      ['an AGENT of the owner team', ada],
      ['a SUPERVISOR outside the owner team (they see every team of the product)', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ])('lets %s split', async (_, actor) => {
      expect(expectOk(await run(actor)).created).toBe(true);
    });

    it.each<[string, ActorRef]>([
      ['an AGENT of a specialist team: they work on escalations, not on the ticket', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product, even in a team with the same id', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
      ['another contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000ca', productId: PRODUCT, companyScope: false }],
    ])('tells %s that the ticket does not exist, so nobody learns which tickets there are', async (_, actor) => {
      expectErr(await run(actor), TicketNotFoundError);
      nothingWritten();
    });

    // ADR-0063 §7: the current assignee of another team of the product splits like the owner team, and only while they have the ticket.
    it('lets the current assignee of another team of the product split, and tells them the ticket does not exist once it is on somebody else', async () => {
      const grace = agent(GRACE, 'AGENT', [SPECIALISTS]);
      await putOriginal({ assigneeId: ADA });
      expectErr(await run(grace), TicketNotFoundError);
      await putOriginal({ assigneeId: GRACE });
      expect(expectOk(await run(grace)).created).toBe(true);
      await putOriginal({ assigneeId: null });
      expectErr(await run(grace, question.id), TicketNotFoundError);
    });

    it('tells the customer who owns the ticket that splitting is not theirs: they know it exists, so this is a refusal, not "not found"', async () => {
      expectErr(await run(customer), SplitNotAllowedError);
      nothingWritten();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-700']])('does not find %s, and repeats nothing the caller typed', async (_, id) => {
      expect(expectErr(await run(ada, second.id, id), TicketNotFoundError).message).not.toContain(id);
    });
  });

  describe('what can be split', () => {
    it('refuses a DISCARDED ticket, writing nothing', async () => {
      await putOriginal({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
      expect(expectErr(await run(ada), TicketNotModifiableError).reason).toBe('DISCARDED');
      nothingWritten();
    });

    it('refuses a frozen ticket, whose message would leave it (ADR-0191 §5)', async () => {
      await putOriginal({ frozenAt: clock.now() });
      expect(expectErr(await run(ada), TicketNotModifiableError).reason).toBe('FROZEN');
      nothingWritten();
    });

    it('freezes at its end what comes from a ticket that will be frozen (ADR-0191 §5)', async () => {
      await putOriginal({ freezesAtEnd: true });
      const { ticketId } = expectOk(await run(ada));
      expect((await tickets.findById(ticketId)).unwrap().freezesAtEnd).toBe(true);
    });

    it('refuses a ticket in triage: it has no product, so nobody sees it here, and nothing is written', async () => {
      await putOriginal({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expectErr(await run(ada), TicketNotFoundError);
      nothingWritten();
    });

    it.each([['a message that does not exist', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'sigue-sin-andar']])('refuses %s as not found, naming nothing', async (_, id) => {
      expect(expectErr(await run(ada, id), MessageNotFoundError).message).not.toContain(id);
      nothingWritten();
    });

    it('refuses a message of ANOTHER ticket as not found: it is named by the ticket it belongs to', async () => {
      const ctx = contexts.create({ actor: customer });
      const other = expectOk(Message.customerMessage({ ticketId: '00000000-0000-7000-8000-0000000000a9', productId: PRODUCT, contactId: JANE, body: 'elsewhere' }, ctx));
      expectOk(await messages.save(other));
      messages.outbox.length = 0;
      expectErr(await run(ada, other.id), MessageNotFoundError);
      nothingWritten();
    });

    it('refuses an internal note: only what the customer wrote in public is split (golden rule 2)', async () => {
      expect(expectErr(await run(ada, note.id), MessageNotSplittableError).reason).toBe('NOT_PUBLIC');
      nothingWritten();
    });

    it('refuses a public message that an agent wrote: it is not the customer\'s', async () => {
      const agentPublic = Message.fromSnapshot({ id: ids.next(), version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: 'We looked into it', createdAt: clock.now(), reply: null, attachmentIds: [] });
      expectOk(await messages.save(agentPublic));
      messages.outbox.length = 0;
      expect(expectErr(await run(ada, agentPublic.id), MessageNotSplittableError).reason).toBe('NOT_FROM_CUSTOMER');
      nothingWritten();
    });
  });

  describe('where it goes', () => {
    it('is refused like OpenTicket when the product takes no tickets, writing nothing and spending no number', async () => {
      intake.withdraw(PRODUCT);
      expectErr(await run(ada), ProductNotAcceptingTicketsError);
      nothingWritten();
      expect(await numbers.next('IBU')).toBe(1);
    });

    it('is refused when the contacts context does not know the contact, before a number is spent', async () => {
      const lonely = new SplitTicket(tickets, messages, new TicketAccessPolicy(), intake, numbers, new FakeContactDirectory(ids), new InMemoryUnitOfWork(), contexts, slaKeeper());
      expect(expectErr(await lonely.execute({ actor: ada, ticketId, messageId: second.id }), InvalidTicketDataError).field).toBe('contactId');
      nothingWritten();
      expect(await numbers.next('IBU')).toBe(1);
    });
  });

  // A split is unique per ticket and message (the store's key), and two agents can ask at once: the loser reads the winner and answers it.
  describe('two splits of the same message at once (the unique key of the store decides)', () => {
    it('answers the ticket of the winner to the loser, and creates nothing more', async () => {
      const winner = expectOk(await run(agent(GRACE, 'SUPERVISOR', [])));
      tickets.outbox.length = 0;
      vi.spyOn(tickets, 'findSplitOf').mockImplementationOnce(() => Promise.resolve(None)); // the loser read before the winner was committed; the later reads are real
      vi.spyOn(tickets, 'save').mockImplementationOnce(() => Promise.resolve(Err(new TicketAlreadyExistsError('SPLIT'))));
      expect(expectOk(await run(ada))).toEqual({ ticketId: winner.ticketId, number: winner.number, created: false });
      expect(tickets.size).toBe(2);
      nothingWritten();
    });

    // ADR-0018: the number is asked of the counter before the transaction and is not given back when the transaction is refused, so the attempt that lost has SPENT one.
    // The sequence has a gap, which is expected and not a bug: only the refusals that are decided before the counter is asked spend nothing (the tests above).
    it('spends a number on the attempt that lost the race: the sequence has a gap, and no ticket has that number', async () => {
      const winner = expectOk(await run(agent(GRACE, 'SUPERVISOR', [])));
      expect(winner.number).toBe('IBU-1');
      vi.spyOn(tickets, 'findSplitOf').mockImplementationOnce(() => Promise.resolve(None)); // the loser read before the winner was committed
      vi.spyOn(tickets, 'save').mockImplementationOnce(() => Promise.resolve(Err(new TicketAlreadyExistsError('SPLIT'))));
      expect(expectOk(await run(ada))).toEqual({ ticketId: winner.ticketId, number: 'IBU-1', created: false }); // it answers the winner's number, not the one it spent
      expect(tickets.snapshots().map((t) => t.number).sort()).toEqual(['IBU-1', 'IBU-700']); // no ticket has IBU-2
      expect(await numbers.next('IBU')).toBe(3); // it went to the attempt that lost
    });

    it('gives up after a few attempts, handing the refusal back', async () => {
      const save = vi.spyOn(tickets, 'save').mockResolvedValue(Err(new TicketAlreadyExistsError('SPLIT')));
      expect(expectErr(await run(ada), TicketAlreadyExistsError).reason).toBe('SPLIT');
      expect(save.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it('does not retry a refusal that is not the key of a split, nor a concurrent modification', async () => {
      const save = vi.spyOn(tickets, 'save').mockResolvedValue(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
      expectErr(await run(ada), TicketAlreadyExistsError);
      save.mockResolvedValue(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await run(ada), ConcurrencyError);
      expect(save.mock.calls).toHaveLength(2);
    });
  });

  describe('personal data (golden rule 7)', () => {
    it('puts neither the body, the address nor the name in an event or a refusal', async () => {
      expectOk(await run(ada));
      const refused = expectErr(await run(customer), SplitNotAllowedError);
      const text = JSON.stringify([tickets.outbox, messages.outbox, refused.message]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY, 'Jane Doe', 'Jane Old Name']) expect(text).not.toContain(secret);
    });
  });

  it('gives the new ticket its own SLA clocks, from its own creation, when the product has its SLA on (ADR-0058 §8)', async () => {
    slaTerms.configure(PRODUCT, slaOn());
    const { ticketId: created } = expectOk(await run(ada));
    expect((await tickets.findById(created)).unwrap().slaClocks?.resolution).toMatchObject({ state: 'RUNNING', since: clock.now(), elapsedMinutes: 0 });
  });
});
