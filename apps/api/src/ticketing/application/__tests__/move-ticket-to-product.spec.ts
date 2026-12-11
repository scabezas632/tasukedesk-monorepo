import { ticketingEventSchemas } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  aCustomField,
  FakeCustomFieldFormDirectory,
  FakeOpenEscalationsReader,
  FakeProductExistenceDirectory,
  FakeProductIntakeDirectory,
  FakeProductMailboxDirectory,
  FakeSlaTermsDirectory,
  FakeStatusDirectory,
  FakeTopicDirectory,
  slaKeeper,
  slaOn,
} from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryCommonReplyRepository } from '../../../../test/in-memory/in-memory-common-reply.repository.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, ValidationFailedError } from '../../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { CommonReply } from '../../domain/common-reply.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InvalidTicketDataError,
  ProductNotAcceptingTicketsError,
  ProductNotInTicketGroupError,
  TicketAlreadyExistsError,
  TicketMoveNotAllowedError,
  TicketNotFoundError,
  TicketNotMovableError,
  TopicNotAvailableError,
} from '../../domain/ticketing.errors.js';
import { GetTicket } from '../get-ticket.js';
import { COPY_MOVED_ATTACHMENTS_TASK, MoveTicketToProduct } from '../move-ticket-to-product.js';
import type { MoveTicketToProductCommand } from '../move-ticket-to-product.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const FROM_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TO_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const NO_TICKETS_PRODUCT = '00000000-0000-7000-8000-0000000000bc';
const FROM_DESK = '00000000-0000-7000-8000-0000000000b1';
const TO_DESK = '00000000-0000-7000-8000-0000000000b2';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b3';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const TO_NEW = '00000000-0000-7000-8000-0000000000c2';
const COMPANY = '00000000-0000-7000-8000-0000000000cd';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const RULE = '00000000-0000-7000-8000-0000000000e9';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const MAILBOX = '00000000-0000-7000-8000-0000000000f8';
const FILE = '00000000-0000-7000-8000-0000000000fa';
const NOTE_FILE = '00000000-0000-7000-8000-0000000000fb';
const REASON = 'Wrong product: this is a billing case for Jane Doe';
const GROUP = '00000000-0000-7000-8000-0000000000d1';
const OTHER_GROUP = '00000000-0000-7000-8000-0000000000d2';
const ALIAS = '00000000-0000-7000-8000-0000000000d3';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], productId = FROM_PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [FROM_DESK]); // the origin's help desk
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: FROM_PRODUCT, companyScope: false };

/** ADR-0095: the help desk moves a ticket that reached the wrong product; the origin is discarded as MOVED and a linked ticket opens in the destination. */
describe('MoveTicketToProduct (ADR-0095 §1-§5, §8, §9)', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let contexts: DefaultDomainContextFactory;
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let commonReplies: InMemoryCommonReplyRepository;
  let attachments: InMemoryAttachmentRepository;
  let products: FakeProductExistenceDirectory;
  let intake: FakeProductIntakeDirectory;
  let topics: FakeTopicDirectory;
  let mailboxes: FakeProductMailboxDirectory;
  let escalations: FakeOpenEscalationsReader;
  let numbers: InMemoryTicketNumberSequence;
  let scheduler: InMemoryScheduler;
  let slaTerms: FakeSlaTermsDirectory;
  let groups: InMemoryGroupMembershipDirectory;
  let customFields: FakeCustomFieldFormDirectory;
  let move: MoveTicketToProduct;
  let originId: string;
  let question: Message; // the opening message: PUBLIC, the customer's, with a file
  let note: Message; // an internal note of an agent of the origin, with a file
  let sentReply: Message; // a PUBLIC reply that reached the customer
  let later: Message; // a later PUBLIC message of the customer
  let failedReply: Message; // a PUBLIC reply that failed: the customer never received it
  let ruleNote: Message; // an internal note a rule wrote
  const OPENED_AT = new Date('2026-11-10T09:00:00.000Z');
  const MOVED_AT = new Date('2026-11-14T12:00:00.000Z');

  beforeEach(async () => {
    clock = new FakeClock(OPENED_AT);
    ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    commonReplies = new InMemoryCommonReplyRepository();
    attachments = new InMemoryAttachmentRepository();
    products = new FakeProductExistenceDirectory();
    products.add(FROM_PRODUCT, TO_PRODUCT, NO_TICKETS_PRODUCT);
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: FROM_PRODUCT, prefix: 'ABC', ownerTeamId: FROM_DESK, statusId: STATUS, workflowVersion: 2 });
    intake.offer({ productId: TO_PRODUCT, prefix: 'IBU', ownerTeamId: TO_DESK, statusId: TO_NEW, workflowVersion: 9 });
    topics = new FakeTopicDirectory();
    mailboxes = new FakeProductMailboxDirectory();
    mailboxes.connect(TO_PRODUCT);
    escalations = new FakeOpenEscalationsReader();
    numbers = new InMemoryTicketNumberSequence();
    scheduler = new InMemoryScheduler(ids);
    slaTerms = new FakeSlaTermsDirectory();
    groups = new InMemoryGroupMembershipDirectory();
    customFields = new FakeCustomFieldFormDirectory();
    move = new MoveTicketToProduct({
      tickets,
      messages,
      conversations,
      commonReplies,
      attachments,
      access: new TicketAccessPolicy(),
      products,
      intake,
      topics,
      mailboxes,
      escalations,
      numbers,
      scheduler,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
      sla: slaKeeper(slaTerms),
      groups,
      customFields,
    });

    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ids.next();
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('ABC', 77)),
          productId: FROM_PRODUCT,
          ownerTeamId: FROM_DESK,
          statusId: STATUS,
          workflowVersion: 2,
          source: 'EMAIL',
          priority: 'HIGH',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
          firstMessageId,
          subject: 'Invoice is wrong',
          firstMessageBody: 'My invoice of October is wrong',
        },
        ctx,
      ),
    );
    originId = opened.id;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 2 }, assigneeId: ADA, tagIds: [TOPIC] })));
    question = expectOk(Message.openingMessage({ id: firstMessageId, ticketId: originId, contactId: JANE, body: 'My invoice of October is wrong', attachmentIds: [FILE] }, ctx));
    clock.advance({ minutes: 5 });
    note = expectOk(Message.internalNote({ ticketId: originId, productId: FROM_PRODUCT, agentId: ADA, body: 'Duplicated charge, see the screenshot', attachmentIds: [NOTE_FILE] }, contexts.create({ actor: ada })));
    clock.advance({ minutes: 5 });
    const reply = expectOk(Message.scheduleReply({ ticketId: originId, productId: FROM_PRODUCT, agentId: ADA, body: 'We are looking into it', signature: null, senderName: 'Ada', sendAt: clock.now() }, contexts.create({ actor: ada })));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(contexts.create({ actor: ada })));
    sentReply = reply;
    clock.advance({ minutes: 5 });
    later = expectOk(Message.customerMessage({ ticketId: originId, productId: FROM_PRODUCT, contactId: JANE, body: 'Any news? Call me on +56 9 8765 4321' }, contexts.create({ actor: customer })));
    clock.advance({ minutes: 5 });
    failedReply = expectOk(Message.scheduleReply({ ticketId: originId, productId: FROM_PRODUCT, agentId: ADA, body: 'Never left', signature: null, senderName: 'Ada', sendAt: clock.now() }, contexts.create({ actor: ada })));
    expectOk(failedReply.startSending());
    expectOk(failedReply.markFailed('RETRIES_EXHAUSTED', contexts.create({ actor: ada })));
    ruleNote = expectOk(Message.automationNote({ ticketId: originId, productId: FROM_PRODUCT, ruleId: RULE, body: 'Auto: VIP customer' }, contexts.create({ actor: ada })));
    for (const message of [question, note, sentReply, later, failedReply, ruleNote]) expectOk(await messages.save(message));
    const fileOf = { type: 'pdf', size: 2048, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN } as const;
    await attachments.add(expectOk(Attachment.received({ id: FILE, ticketId: originId, messageId: question.id, contactId: JANE, filename: 'Factura Jane.pdf', ...fileOf, receivedAt: OPENED_AT, derived: false }, AttachmentLimits.DEFAULTS)));
    const noteFile = expectOk(Attachment.upload({ id: NOTE_FILE, ticketId: originId, agentId: ADA, filename: 'captura.pdf', ...fileOf, uploadedAt: OPENED_AT }, AttachmentLimits.DEFAULTS));
    expectOk(noteFile.linkTo(note.id, { ticketId: originId, agentId: ADA }));
    await attachments.add(noteFile);
    expectOk(await conversations.save(EmailConversation.start({ ticketId: originId, participants: ['boss@acme.example.com'], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } })));
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
    clock.advance({ milliseconds: MOVED_AT.getTime() - clock.now().getTime() });
  });

  const run = (override: Partial<MoveTicketToProductCommand> = {}) => move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON, ...override });
  const ticket = async (id: string) => (await tickets.findById(id)).unwrap();
  const putOrigin = async (override: Partial<TicketSnapshot>): Promise<void> => {
    const stored = (await ticket(originId)).toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored, ...override })));
    tickets.outbox.length = 0;
  };
  const nothingWritten = async (): Promise<void> => {
    expect([tickets.outbox, messages.outbox, scheduler.tasks]).toEqual([[], [], []]);
    expect((await ticket(originId)).ticketState.type).toBe('PRODUCT');
    expect((await messages.findByTicket(originId)).length).toBe(6);
  };

  describe('what it makes', () => {
    it('discards the origin as MOVED, pointing to a new ticket of the destination, and answers both ids and the new number', async () => {
      const result = expectOk(await run());
      expect(result).toEqual({ fromTicketId: originId, ticketId: expect.any(String), number: 'IBU-1', created: true });
      const origin = await ticket(originId);
      expect(origin.discardInfo()).toEqual({ reason: 'MOVED', discardedAt: MOVED_AT, previous: { statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 2 }, movedToTicketId: result.ticketId });
      expect(origin.toSnapshot()).toMatchObject({ productId: FROM_PRODUCT, ownerTeamId: FROM_DESK, assigneeId: ADA, number: 'ABC-77' }); // ADR-0025: nothing changes product
    });

    it('opens the new ticket in the destination: its number, help desk, default NEW status and workflow, the origin MOVE, the case facts, no assignee, tags or topic', async () => {
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).toSnapshot()).toMatchObject({
        number: 'IBU-1',
        productId: TO_PRODUCT,
        ownerTeamId: TO_DESK,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: TO_NEW, statusCategory: 'NEW', workflowVersion: 9 },
        priority: 'HIGH',
        topicId: null,
        tagIds: [],
        source: 'EMAIL',
        externalId: null,
        contactId: JANE,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
        origin: { kind: 'MOVE', ticketId: originId },
        subject: 'Invoice is wrong',
        originalSubject: 'Invoice is wrong',
        createdAt: MOVED_AT,
        firstResponseAt: null,
        messageCount: 4, // the question, the sent reply, the later message and the reason
      });
    });

    it('takes an active topic of the destination, and refuses one that is not', async () => {
      topics.allow(TO_PRODUCT, TOPIC);
      const { ticketId } = expectOk(await run({ topicId: TOPIC.toUpperCase() }));
      expect((await ticket(ticketId)).toSnapshot().topicId).toBe(TOPIC);
    });

    it('copies the public conversation the customer saw, in its order and with its instants and authors, plus the chosen notes, each saying where it comes from', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const thread = (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot());
      expect(thread.map(({ visibility, author, body, createdAt, copiedFrom }) => ({ visibility, author, body, createdAt, copiedFrom }))).toEqual([
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: 'My invoice of October is wrong', createdAt: question.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: question.id } },
        { visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA }, body: 'Duplicated charge, see the screenshot', createdAt: note.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: note.id } },
        { visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: 'We are looking into it', createdAt: sentReply.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: sentReply.id } },
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: 'Any news? Call me on +56 9 8765 4321', createdAt: later.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: later.id } },
        { visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA }, body: REASON, createdAt: MOVED_AT, copiedFrom: undefined },
      ]);
      expect((await ticket(ticketId)).toSnapshot().messageCount).toBe(5);
      expect(thread.every((message) => message.reply === null)).toBe(true); // a copied reply has no delivery of its own (golden rule 4)
    });

    it('copies no note unless chosen, and never the failed reply nor the note of a rule', async () => {
      const { ticketId } = expectOk(await run());
      const copied = (await messages.findByTicket(ticketId)).map((message) => message.copiedFrom?.messageId);
      expect(copied).toEqual([question.id, sentReply.id, later.id, undefined]);
    });

    it('keeps the reason as an INTERNAL note of the agent in both tickets, at the instant of the move', async () => {
      const { ticketId } = expectOk(await run());
      const lastOf = async (id: string) => (await messages.findByTicket(id)).at(-1)?.toSnapshot();
      for (const id of [originId, ticketId]) expect(await lastOf(id)).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA }, body: REASON, bodyFormat: 'PLAIN', createdAt: MOVED_AT });
      expect((await ticket(originId)).toSnapshot()).toMatchObject({ messageCount: 2, lastMessageAt: MOVED_AT }); // the origin counted its new note (opening message + reason)
    });

    it('gives every copied file an id of its own and schedules ONE copy task with ids only, in the same unit of work', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const thread = await messages.findByTicket(ticketId);
      const [questionCopy, noteCopy] = [thread[0], thread[1]];
      const [questionFile, noteFile] = [questionCopy?.attachmentIds[0], noteCopy?.attachmentIds[0]];
      expect([questionFile, noteFile].every((id) => id !== undefined && id !== FILE && id !== NOTE_FILE)).toBe(true);
      expect(scheduler.tasks).toEqual([
        expect.objectContaining({
          type: COPY_MOVED_ATTACHMENTS_TASK,
          runAt: MOVED_AT,
          dedupeKey: `${COPY_MOVED_ATTACHMENTS_TASK}:${ticketId}`,
          payload: {
            fromTicketId: originId,
            toTicketId: ticketId,
            copies: [
              { sourceAttachmentId: FILE, attachmentId: questionFile, messageId: questionCopy?.id },
              { sourceAttachmentId: NOTE_FILE, attachmentId: noteFile, messageId: noteCopy?.id },
            ],
          },
        }),
      ]);
      expect(JSON.stringify(scheduler.tasks)).not.toMatch(/Jane|invoice|Duplicated|Wrong product/);
    });

    it('writes the copy of every copied file COPYING on the new ticket and its copied message, with the facts of its source and the move as its upload (ADR-0076 §4), in the same unit of work', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const thread = await messages.findByTicket(ticketId);
      const [questionCopy, noteCopy] = [thread[0], thread[1]];
      const copies = await attachments.findByMessages([questionCopy?.id ?? '', noteCopy?.id ?? '']);
      expect(copies.map((file) => file.toSnapshot())).toEqual([
        expect.objectContaining({ id: questionCopy?.attachmentIds[0], ticketId, messageId: questionCopy?.id, state: AttachmentState.COPYING, filename: 'Factura Jane.pdf', uploadedBy: JANE, uploadedAt: MOVED_AT, scanStatus: 'CLEAN' }),
        expect.objectContaining({ id: noteCopy?.attachmentIds[0], ticketId, messageId: noteCopy?.id, state: AttachmentState.COPYING, filename: 'captura.pdf', uploadedBy: ADA }),
      ]);
      expect((await attachments.findByIds([FILE, NOTE_FILE])).map((file) => file.toSnapshot().state)).toEqual([AttachmentState.LINKED, AttachmentState.LINKED]); // the origin keeps its own
    });

    it('writes the copy of an expired file expired, and leaves it out of the copy task: there is nothing to copy', async () => {
      expect(await attachments.claimForExpiry(FILE)).toBe(true);
      expect(await attachments.markExpired(FILE, OPENED_AT)).toBe(true);
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const [questionCopy, noteCopy] = await messages.findByTicket(ticketId);
      expect((await attachments.findByMessages([questionCopy?.id ?? ''])).map((file) => file.toSnapshot())).toEqual([
        expect.objectContaining({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: OPENED_AT }),
      ]);
      expect(scheduler.tasks.map((task) => task.payload)).toEqual([expect.objectContaining({ copies: [expect.objectContaining({ sourceAttachmentId: NOTE_FILE, messageId: noteCopy?.id })] })]);
    });

    it('copies no file whose row is not of the message it names, and schedules nothing for it', async () => {
      await attachments.remove(NOTE_FILE);
      const other = expectOk(Attachment.upload({ id: NOTE_FILE, ticketId: originId, agentId: ADA, filename: 'otro.pdf', type: 'pdf', size: 1, sha256: 'b'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: OPENED_AT }, AttachmentLimits.DEFAULTS));
      expectOk(other.linkTo(later.id, { ticketId: originId, agentId: ADA })); // another message's file
      await attachments.add(other);
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const noteCopy = (await messages.findByTicket(ticketId))[1];
      expect(await attachments.findByMessages([noteCopy?.id ?? ''])).toEqual([]);
      expect(scheduler.tasks.map((task) => task.payload)).toEqual([expect.objectContaining({ copies: [expect.objectContaining({ sourceAttachmentId: FILE })] })]);
    });

    it('schedules no copy task when nothing copied has a file', async () => {
      const bare = await moveFreshTicketWithoutFiles();
      expectOk(await move.execute({ actor: ada, ticketId: bare, productId: TO_PRODUCT, reason: REASON }));
      expect(scheduler.tasks).toEqual([]);
    });

    it('copies the participants of the e-mail conversation, with no thread of the origin\'s mailbox', async () => {
      const { ticketId } = expectOk(await run());
      expect((await conversations.findByTicket(ticketId)).unwrap().toSnapshot()).toEqual({ id: ticketId, version: 1, participants: ['boss@acme.example.com'], awaitingFirstReply: [], senderAuthenticated: true, threads: [] });
    });

    it('records ticket-discarded (MOVED) of the origin, ticket-opened (MOVE) and ticket-moved-to-product of the new ticket, and nothing for the copies or notes, ids only', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      expect(tickets.outbox.map((event) => [event.type, event.aggregateId])).toEqual([
        ['ticketing.ticket-opened', ticketId],
        ['ticketing.ticket-moved-to-product', ticketId],
        ['ticketing.ticket-discarded', originId],
      ]);
      expect(messages.outbox).toEqual([]); // no new message, no delivery, no integration (golden rules 1 and 4)
      const thread = await messages.findByTicket(ticketId);
      const fromNote = (await messages.findByTicket(originId)).at(-1);
      expect(tickets.outbox[1]?.payload).toEqual({ fromTicketId: originId, toTicketId: ticketId, fromProductId: FROM_PRODUCT, toProductId: TO_PRODUCT, fromNoteId: fromNote?.id, toNoteId: thread.at(-1)?.id });
      expect(tickets.outbox[0]?.payload).toMatchObject({ originKind: 'MOVE', originTicketId: originId, messageId: thread[0]?.id });
      expect(tickets.outbox[2]?.payload).toMatchObject({ reason: 'MOVED' });
      for (const event of tickets.outbox) expect(ticketingEventSchemas[event.type as keyof typeof ticketingEventSchemas].safeParse(event.payload).success).toBe(true);
      expect(JSON.stringify(tickets.outbox)).not.toMatch(/Wrong product|Jane|acme|invoice/i); // golden rule 7: the reason never travels
    });

    it('starts the clocks of the new ticket at the move, with the destination\'s SLA, and pauses the origin\'s like a discard', async () => {
      slaTerms.configure(TO_PRODUCT, slaOn());
      slaTerms.configure(FROM_PRODUCT, slaOn());
      await putOrigin({ sla: null });
      const origin = await ticket(originId);
      const ctx = contexts.create({ actor: ada });
      origin.startSlaClocks(slaOn(), ctx);
      expectOk(await tickets.save(origin));
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).slaClocks).toMatchObject({ firstResponse: { state: 'RUNNING', since: MOVED_AT, elapsedMinutes: 0 }, resolution: { state: 'RUNNING', since: MOVED_AT } });
      expect((await ticket(originId)).slaClocks?.resolution.state).toBe('PAUSED');
    });

    // ADR-0095 §4 (intended): the customer DID receive the copied conversation, so the new ticket is answered and its customer wrote in it; but a copied reply
    // is no delivery: it never sets the first response, which only a real delivery of the destination's help desk meets.
    it('counts a copied public reply as an agent\'s public message and the copied customer messages as written by the customer, without a first response', async () => {
      const { ticketId } = expectOk(await run());
      expect(await messages.hasPublicAgentMessage(ticketId)).toBe(true);
      const thread = await messages.findByTicket(ticketId);
      expect(thread.some((message) => message.writtenByCustomerSince(sentReply.toSnapshot().createdAt))).toBe(true);
      expect((await ticket(ticketId)).toSnapshot().firstResponseAt).toBeNull();
      expect(thread.map((message) => message.deliveryStatus)).toEqual([undefined, undefined, undefined, undefined]);
    });
  });

  describe('the custom field values (ADR-0118 §11)', () => {
    const [PROJECT, SITE, PLAN, LEGACY, TO_PROJECT, TO_SITE, TO_PLAN, TO_LEGACY] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `00000000-0000-7000-8000-00000000f0${String(n).padStart(2, '0')}`) as [string, string, string, string, string, string, string, string];
    const VALUES = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Canary obra' },
      { fieldId: SITE, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Obra Las Condes' },
      { fieldId: PLAN, key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', value: 3 },
      { fieldId: LEGACY, key: 'since', fill: 'MANUAL', value: '2026-11-01' }, // written before phase 3: no type
    ] as const;

    beforeEach(async () => {
      customFields.define(FROM_PRODUCT, [
        aCustomField({ id: PROJECT, key: 'project' }),
        aCustomField({ id: SITE, key: 'workSite', type: 'SELECT', source: 'HOST' }),
        aCustomField({ id: PLAN, key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false }),
        aCustomField({ id: LEGACY, key: 'since', type: 'DATE' }),
      ]);
      await putOrigin({ customFields: VALUES.map((v) => ({ ...v })) });
    });

    it('carries the values whose key is an active field of the destination with the same type and fill, under its ids; the rest stay on the origin only', async () => {
      customFields.define(TO_PRODUCT, [
        aCustomField({ id: TO_PROJECT, key: 'project', type: 'NUMBER' }), // another type
        aCustomField({ id: TO_SITE, key: 'workSite', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' }),
        aCustomField({ id: TO_PLAN, key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false }), // another trust
        aCustomField({ id: TO_LEGACY, key: 'since', type: 'DATE' }),
      ]);
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).customFields).toEqual([
        { fieldId: TO_SITE, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Obra Las Condes' },
        { fieldId: TO_LEGACY, key: 'since', type: 'DATE', fill: 'MANUAL', value: '2026-11-01' },
      ]);
      expect((await ticket(originId)).customFields).toEqual(VALUES);
      expect(JSON.stringify([...tickets.outbox, ...messages.outbox])).not.toContain('Canary obra');
    });

    it('moves with no value to a destination without a catalog', async () => {
      expect((await ticket(expectOk(await run()).ticketId)).customFields).toEqual([]);
    });

    it('carries no value to an archived field of the destination', async () => {
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_SITE, key: 'workSite', type: 'SELECT', source: 'HOST', archived: true })]);
      expect((await ticket(expectOk(await run()).ticketId)).customFields).toEqual([]);
    });
  });

  // ADR-0143 §9: the files of a FILE field are inherited as COPIES the copy task makes, never the original ids.
  describe('the files of a FILE custom field (ADR-0143 §9)', () => {
    const [PLANS, TO_PLANS, ONLY, DOC, EXTRA, PRIVATE] = [1, 2, 3, 4, 5, 6].map((n) => `00000000-0000-7000-8000-00000000e0${String(n).padStart(2, '0')}`) as [string, string, string, string, string, string];
    const stored = (id: string, over: { messageId: string | null; type?: 'pdf' | 'docx' | 'png'; state?: 'LINKED' | 'COPYING' }) =>
      Attachment.fromSnapshot({
        ...expectOk(Attachment.received({ id, ticketId: originId, messageId: question.id, contactId: JANE, filename: `${id.slice(-3)}.${over.type ?? 'pdf'}`, type: over.type ?? 'pdf', size: 100, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: OPENED_AT, derived: false }, AttachmentLimits.DEFAULTS)).toSnapshot(),
        messageId: over.messageId,
        customFieldId: PLANS,
        ...(over.state === undefined ? {} : { state: over.state }),
      } as never);
    const hold = async (...ids: string[]): Promise<void> => putOrigin({ customFields: [{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: ids }] });

    beforeEach(async () => {
      customFields.define(FROM_PRODUCT, [aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 10 })]);
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'FILE', maxFiles: 2, accepts: ['PDF'] })]);
      await attachments.remove(FILE);
      await attachments.add(stored(FILE, { messageId: question.id })); // a file of the first message that is in the field too
      for (const [id, type] of [[ONLY, 'pdf'], [DOC, 'docx'], [EXTRA, 'pdf']] as const) await attachments.add(stored(id, { messageId: null, type }));
    });

    it('gives the new ticket copies of the files that fit the destination field (maxFiles in order, accepted categories), each in the destination field with no message, COPYING; the rest stay on the original', async () => {
      await hold(FILE, ONLY, DOC, EXTRA);
      const { ticketId } = expectOk(await run());
      const value = (await ticket(ticketId)).customFields.find((v) => v.key === 'plans');
      expect(value).toMatchObject({ fieldId: TO_PLANS, type: 'FILE', fill: 'MANUAL' });
      const copyIds = value?.value as string[];
      expect(copyIds).toHaveLength(2);
      expect(copyIds).not.toContain(FILE);
      expect(copyIds).not.toContain(ONLY);
      const copies = await attachments.findByIds(copyIds);
      expect(copyIds.map((id) => copies.find((c) => c.id === id)?.toSnapshot())).toEqual([
        expect.objectContaining({ ticketId, messageId: null, customFieldId: TO_PLANS, state: AttachmentState.COPYING, uploadedAt: MOVED_AT, filename: `${FILE.slice(-3)}.pdf` }),
        expect.objectContaining({ ticketId, messageId: null, customFieldId: TO_PLANS, state: AttachmentState.COPYING, uploadedAt: MOVED_AT, filename: `${ONLY.slice(-3)}.pdf` }),
      ]);
      expect(scheduler.tasks[0]?.payload).toMatchObject({ toTicketId: ticketId, copies: expect.arrayContaining([{ sourceAttachmentId: FILE, attachmentId: copyIds[0], messageId: null }, { sourceAttachmentId: ONLY, attachmentId: copyIds[1], messageId: null }]) });
      // the original keeps its value and its rows, in its field
      expect((await ticket(originId)).customFields).toEqual([{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [FILE, ONLY, DOC, EXTRA] }]);
      expect((await attachments.findByIds([FILE, ONLY, DOC, EXTRA])).map((f) => [f.toSnapshot().state, f.customFieldId])).toEqual(expect.arrayContaining([[AttachmentState.LINKED, PLANS]]));
      expect((await attachments.findByIds([FILE, ONLY, DOC, EXTRA])).every((f) => f.toSnapshot().state === AttachmentState.LINKED && f.customFieldId === PLANS)).toBe(true);
      expect(JSON.stringify([...tickets.outbox, ...messages.outbox])).not.toContain('Factura Jane');
    });

    it('inherits nothing, and copies nothing, when no file fits or the destination has no such field', async () => {
      await hold(DOC);
      expect((await ticket(expectOk(await run()).ticketId)).customFields).toEqual([]);
      expect(scheduler.tasks.flatMap((task) => (task.payload as { copies: { messageId: string | null }[] }).copies).filter((c) => c.messageId === null)).toEqual([]);
    });

    it('inherits no FILE value for a destination field of another type, an archived one or none (the ids are never copied over)', async () => {
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'TEXT' })]);
      await hold(FILE, ONLY);
      expect((await ticket(expectOk(await run()).ticketId)).customFields).toEqual([]);
    });

    it('copies an expired file as already expired, with nothing to copy, and does not copy a file of another ticket named by the value', async () => {
      expect(await attachments.claimForExpiry(ONLY)).toBe(true);
      expect(await attachments.markExpired(ONLY, OPENED_AT)).toBe(true);
      const foreign = Attachment.fromSnapshot({ ...stored(PRIVATE, { messageId: null }).toSnapshot(), ticketId: '00000000-0000-7000-8000-0000000000ff' } as never);
      await attachments.add(foreign);
      await hold(ONLY, PRIVATE);
      const { ticketId } = expectOk(await run());
      const copyIds = (await ticket(ticketId)).customFields.find((v) => v.key === 'plans')?.value as string[];
      expect(copyIds).toHaveLength(1);
      expect((await attachments.findById(copyIds[0] as string)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, customFieldId: TO_PLANS, messageId: null });
      expect(scheduler.tasks.flatMap((task) => (task.payload as { copies: { attachmentId: string }[] }).copies.map((c) => c.attachmentId))).not.toContain(copyIds[0]);
    });
  });

  describe('the files a FILE value names must be in that field (ADR-0143 §9)', () => {
    const [PLANS, TO_PLANS, IN_FIELD, OF_NOTE, OF_OTHER_FIELD] = [1, 2, 3, 4, 5].map((n) => `00000000-0000-7000-8000-00000000e1${String(n).padStart(2, '0')}`) as [string, string, string, string, string];
    const OTHER_FIELD = '00000000-0000-7000-8000-00000000e1ff';
    const row = (id: string, customFieldId: string | undefined) =>
      Attachment.fromSnapshot({
        ...expectOk(Attachment.received({ id, ticketId: originId, messageId: question.id, contactId: JANE, filename: `${id.slice(-3)}.pdf`, type: 'pdf', size: 100, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: OPENED_AT, derived: false }, AttachmentLimits.DEFAULTS)).toSnapshot(),
        ...(customFieldId === undefined ? {} : { customFieldId }),
      } as never);

    it('copies no file whose row is in another field or in no field (an internal note file), and keeps the ones in the field', async () => {
      customFields.define(FROM_PRODUCT, [aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 10 })]);
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'FILE', maxFiles: 10 })]);
      await attachments.add(row(IN_FIELD, PLANS));
      await attachments.add(row(OF_NOTE, undefined));
      await attachments.add(row(OF_OTHER_FIELD, OTHER_FIELD));
      await putOrigin({ customFields: [{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [OF_NOTE, IN_FIELD, OF_OTHER_FIELD] }] });
      const { ticketId } = expectOk(await run());
      const copyIds = (await ticket(ticketId)).customFields.find((v) => v.key === 'plans')?.value as string[];
      expect(copyIds).toHaveLength(1);
      expect((await attachments.findById(copyIds[0] as string)).unwrap().toSnapshot()).toMatchObject({ ticketId, filename: `${IN_FIELD.slice(-3)}.pdf`, customFieldId: TO_PLANS, messageId: null });
      expect(scheduler.tasks.flatMap((task) => (task.payload as { copies: { sourceAttachmentId: string }[] }).copies.map((c) => c.sourceAttachmentId)).filter((id) => id !== FILE)).toEqual([IN_FIELD]);
      expect((await attachments.findByIds([OF_NOTE, OF_OTHER_FIELD])).map((f) => [f.id, f.customFieldId])).toEqual(expect.arrayContaining([[OF_NOTE, undefined], [OF_OTHER_FIELD, OTHER_FIELD]])); // the originals are untouched
    });

    it('inherits no value when none of its files is in the field', async () => {
      customFields.define(FROM_PRODUCT, [aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 10 })]);
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'FILE', maxFiles: 10 })]);
      await attachments.add(row(OF_NOTE, undefined));
      await putOrigin({ customFields: [{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [OF_NOTE] }] });
      expect((await ticket(expectOk(await run()).ticketId)).customFields).toEqual([]);
    });

    it('never copies more files than the original holds into a destination field with a larger maxFiles: the shared field quota is not exceeded and the source is untouched', async () => {
      const [A, B] = ['00000000-0000-7000-8000-00000000e2a1', '00000000-0000-7000-8000-00000000e2b1'];
      const [TO_A, TO_B] = ['00000000-0000-7000-8000-00000000e2a2', '00000000-0000-7000-8000-00000000e2b2'];
      const ids = (prefix: string) => [1, 2, 3, 4, 5].map((n) => `00000000-0000-7000-8000-00000000${prefix}0${n}`);
      customFields.define(FROM_PRODUCT, [aCustomField({ id: A, key: 'a', type: 'FILE', maxFiles: 5 }), aCustomField({ id: B, key: 'b', type: 'FILE', maxFiles: 5 })]);
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_A, key: 'a', type: 'FILE', maxFiles: 50 }), aCustomField({ id: TO_B, key: 'b', type: 'FILE', maxFiles: 50 })]);
      for (const id of ids('e3')) await attachments.add(row(id, A));
      for (const id of ids('e4')) await attachments.add(row(id, B));
      await putOrigin({ customFields: [{ fieldId: A, key: 'a', type: 'FILE', fill: 'MANUAL', value: ids('e3') }, { fieldId: B, key: 'b', type: 'FILE', fill: 'MANUAL', value: ids('e4') }] });
      const { ticketId } = expectOk(await run());
      const values = (await ticket(ticketId)).customFields;
      expect(values.map((v) => (v.value as string[]).length)).toEqual([5, 5]);
      const copies = await attachments.findInFields(ticketId);
      expect(copies).toHaveLength(10); // exactly maxFieldFiles: the quota of the new ticket holds
      expect(copies.length).toBeLessThanOrEqual(AttachmentLimits.DEFAULTS.maxFieldFiles);
      expect(copies.reduce((sum, c) => sum + c.toSnapshot().size, 0)).toBeLessThanOrEqual(AttachmentLimits.DEFAULTS.maxFieldBytes);
      expect((await ticket(originId)).customFields.map((v) => (v.value as string[]).length)).toEqual([5, 5]);
      expect((await attachments.findByIds([...ids('e3'), ...ids('e4')])).every((f) => f.toSnapshot().state === AttachmentState.LINKED && f.customFieldId !== undefined && [A, B].includes(f.customFieldId))).toBe(true);
    });
  });

  describe('who may move it (ADR-0095 §2, golden rule 9)', () => {
    it.each([
      ['a SUPERVISOR outside the help desk', agent(GRACE, 'SUPERVISOR', [SPECIALISTS]), TicketMoveNotAllowedError],
      ['a PRODUCT_ADMIN outside the help desk', agent(GRACE, 'PRODUCT_ADMIN', []), TicketMoveNotAllowedError],
      ['the customer who owns it', customer, TicketMoveNotAllowedError],
      ['an AGENT of the product outside the help desk', agent(GRACE, 'AGENT', [SPECIALISTS]), TicketNotFoundError],
      ['an agent of the destination only', agent(LINUS, 'PRODUCT_ADMIN', [TO_DESK], TO_PRODUCT), TicketNotFoundError],
      ['an agent with no role', agent(LINUS, null, [FROM_DESK]), TicketNotFoundError],
    ] as const)('refuses %s, writing nothing', async (_, actor, error) => {
      expect((await run({ actor })).unwrapErr()).toBeInstanceOf(error);
      await nothingWritten();
    });

    it('lets a help desk member who is a SUPERVISOR move it', async () => {
      expectOk(await run({ actor: agent(GRACE, 'SUPERVISOR', [FROM_DESK]) }));
    });

    it('says "not found" for a ticket that does not exist or an id that is not one', async () => {
      expectErr(await run({ ticketId: '00000000-0000-7000-8000-0000000000ff' }), TicketNotFoundError);
      expectErr(await run({ ticketId: 'ABC-77' }), TicketNotFoundError);
    });
  });

  describe('what can move, and where (ADR-0095 §2)', () => {
    it.each([
      ['SOLVED', { state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 2 } } as const],
      ['CLOSED', { state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 2 } } as const],
      ['DISCARDED', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: MOVED_AT, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 2 } } } as const],
    ])('refuses a ticket that is %s', async (reason, override) => {
      await putOrigin(override);
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe(reason);
      expect([tickets.outbox, messages.outbox, scheduler.tasks]).toEqual([[], [], []]);
    });

    it('refuses a ticket in triage as PENDING_TRIAGE to the triage team, and as not found to anyone else', async () => {
      await putOrigin({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('PENDING_TRIAGE');
      expectErr(await run({ actor: agent(LINUS, 'AGENT', []) }), TicketNotFoundError);
    });

    it('refuses its own product as SAME_PRODUCT', async () => {
      expect(expectErr(await run({ productId: FROM_PRODUCT }), TicketNotMovableError).reason).toBe('SAME_PRODUCT');
      await nothingWritten();
    });

    it('refuses a ticket with an open escalation, as origin or linked (ADR-0066), as OPEN_ESCALATIONS', async () => {
      escalations.open(originId);
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('OPEN_ESCALATIONS');
      await nothingWritten();
    });

    it.each([
      ['SCHEDULED', (reply: Message) => reply],
      [
        'SENDING',
        (reply: Message) => {
          expectOk(reply.startSending());
          return reply;
        },
      ],
    ])('refuses a ticket with a public reply %s as REPLY_PENDING', async (_, state) => {
      const pending = expectOk(Message.scheduleReply({ ticketId: originId, productId: FROM_PRODUCT, agentId: ADA, body: 'On its way', signature: null, senderName: 'Ada', sendAt: MOVED_AT }, contexts.create({ actor: ada })));
      expectOk(await messages.save(state(pending)));
      messages.outbox.length = 0;
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('REPLY_PENDING');
      expect([tickets.outbox, messages.outbox, scheduler.tasks]).toEqual([[], [], []]);
    });

    it('refuses a ticket a common reply is still preparing a reply for (ADR-0076 §4) as REPLY_PENDING', async () => {
      const common = expectOk(
        CommonReply.request({ productId: FROM_PRODUCT, ownerTeamId: FROM_DESK, group: { kind: 'RELATED', ticketId: originId }, sourceTicketId: originId, authorId: ADA, body: 'The outage is over', attachmentIds: [], ticketIds: [originId] }, contexts.create({ actor: ada })),
      );
      expectOk(await commonReplies.save(common));
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('REPLY_PENDING');
      await nothingWritten();
    });

    it('refuses an e-mail ticket to a destination without a connected mailbox as DESTINATION_HAS_NO_MAILBOX', async () => {
      mailboxes.disconnect(TO_PRODUCT);
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('DESTINATION_HAS_NO_MAILBOX');
      await nothingWritten();
    });

    it('moves a ticket of another channel to a destination without a mailbox', async () => {
      mailboxes.disconnect(TO_PRODUCT);
      await putOrigin({ source: 'WEB' });
      expectOk(await run());
    });

    it('says "not found" for a destination that is not a product of the organization, and refuses one that takes no tickets', async () => {
      expectErr(await run({ productId: '00000000-0000-7000-8000-0000000000bf' }), ProductNotFoundError);
      expectErr(await run({ productId: NO_TICKETS_PRODUCT }), ProductNotAcceptingTicketsError);
      await nothingWritten();
    });

    it('refuses a topic that is not an active topic of the destination', async () => {
      topics.allow(FROM_PRODUCT, TOPIC); // the origin's catalog is not the destination's
      expectErr(await run({ topicId: TOPIC }), TopicNotAvailableError);
      expect(expectErr(await run({ topicId: 'billing' }), InvalidTicketDataError).field).toBe('topicId');
      await nothingWritten();
    });

    it('spends no number on a refusal', async () => {
      escalations.open(originId);
      expectErr(await run(), TicketNotMovableError);
      escalations.close(originId);
      expect(expectOk(await run()).number).toBe('IBU-1');
    });
  });

  describe('what it takes (ADR-0095 §4, §9)', () => {
    it.each([
      ['an empty reason', { reason: '   ' }],
      ['a reason over 2000 characters', { reason: 'x'.repeat(2001) }],
    ])('refuses %s as invalid data, writing nothing', async (_, override) => {
      expect(expectErr(await run(override), InvalidTicketDataError).field).toBe('reason');
      await nothingWritten();
    });

    it('takes a reason of exactly 2000 characters', async () => {
      expectOk(await run({ reason: 'x'.repeat(2000) }));
    });

    it.each([
      ['a PUBLIC message', () => later.id],
      ['a note a rule wrote', () => ruleNote.id],
      ['a note of another ticket', () => '00000000-0000-7000-8000-0000000000fe'],
      ['a value that is not an id', () => 'note-1'],
    ])('refuses %s as a note to carry, without repeating it', async (_, noteId) => {
      const error = expectErr(await run({ noteIds: [noteId()] }), ValidationFailedError);
      expect([error.code, error.field]).toEqual(['VALIDATION_FAILED', 'noteIds']);
      expect(error.message).not.toContain(noteId());
      await nothingWritten();
    });

    it('refuses more than 50 notes, and takes the same note twice once', async () => {
      expect(expectErr(await run({ noteIds: Array.from({ length: 51 }, () => note.id) }), ValidationFailedError).field).toBe('noteIds');
      const { ticketId } = expectOk(await run({ noteIds: [note.id, note.id.toUpperCase()] }));
      expect((await messages.findByTicket(ticketId)).filter((message) => message.copiedFrom?.messageId === note.id)).toHaveLength(1);
    });

    it('refuses a destination that is not an id as invalid data', async () => {
      expect(expectErr(await run({ productId: 'IBU' }), InvalidTicketDataError).field).toBe('productId');
    });

    it('refuses a stale expectedVersion as a concurrent modification, and takes the current one', async () => {
      const { version } = await ticket(originId);
      expectErr(await run({ expectedVersion: version - 1 }), ConcurrencyError);
      await nothingWritten();
      expectOk(await run({ expectedVersion: version }));
    });
  });

  describe('idempotency and races (ADR-0095 §9)', () => {
    it('answers the ticket a first move to the same product made, writing nothing, even with the version read before it', async () => {
      const { version } = await ticket(originId);
      const first = expectOk(await run());
      tickets.outbox.length = 0;
      const again = expectOk(await run({ expectedVersion: version, productId: TO_PRODUCT.toUpperCase() }));
      expect(again).toEqual({ ...first, created: false });
      expect([tickets.outbox, messages.outbox]).toEqual([[], []]);
      expect(scheduler.tasks).toHaveLength(1); // the first move's
    });

    it('refuses a moved ticket to another product as DISCARDED', async () => {
      expectOk(await run());
      intake.offer({ productId: NO_TICKETS_PRODUCT, prefix: 'XYZ', ownerTeamId: TO_DESK, statusId: TO_NEW, workflowVersion: 1 });
      expect(expectErr(await run({ productId: NO_TICKETS_PRODUCT }), TicketNotMovableError).reason).toBe('DISCARDED');
    });

    it('refuses as DISCARDED a moved ticket whose new ticket cannot be found, instead of failing', async () => {
      expectOk(await run());
      const movedTo = (await ticket(originId)).discardInfo()?.movedToTicketId;
      const findById = tickets.findById.bind(tickets);
      vi.spyOn(tickets, 'findById').mockImplementation((id) => (id === movedTo ? Promise.resolve(None) : findById(id))); // a broken store lost it
      expect(expectErr(await run(), TicketNotMovableError).reason).toBe('DISCARDED');
    });

    it('retries in a new unit of work when the store refuses the key of the move, and answers what that one finds', async () => {
      vi.spyOn(tickets, 'save').mockImplementationOnce(() => Promise.resolve(Err(new TicketAlreadyExistsError('MOVE'))));
      const result = expectOk(await run());
      expect(result.created).toBe(true);
      expect((await ticket(originId)).discardInfo()?.movedToTicketId).toBe(result.ticketId);
    });
  });

  /** A WEB ticket of the origin product with one customer message and no file. */
  async function moveFreshTicketWithoutFiles(): Promise<string> {
    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ids.next();
    const bare = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('ABC', 78)),
          productId: FROM_PRODUCT,
          ownerTeamId: FROM_DESK,
          statusId: STATUS,
          workflowVersion: 2,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId,
          firstMessageBody: 'Hello',
        },
        ctx,
      ),
    );
    expectOk(await tickets.save(bare));
    expectOk(await messages.save(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: bare.id, contactId: JANE, body: 'Hello' }, ctx))));
    tickets.outbox.length = 0;
    return bare.id;
  }

  // ADR-0095 §4, §5 (T8): each ticket names the other by its number; the link opens only for whoever reads that ticket (ADR-0017), the copies say what they copy.
  describe('the views of the two tickets', () => {
    const reader = () => {
      const statuses = new FakeStatusDirectory();
      statuses.set(FROM_PRODUCT, STATUS, 'OPEN');
      statuses.set(TO_PRODUCT, TO_NEW, 'NEW');
      return new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments);
    };
    const agentView = async (actor: ActorRef, ticketId: string) => {
      const view = expectOk(await reader().execute({ actor, ticketId }));
      if (view.viewer !== 'AGENT') throw new Error("an agent reads the agents' view");
      return view;
    };
    const grace = agent(GRACE, 'AGENT', [TO_DESK], TO_PRODUCT); // the destination's help desk
    const both: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: FROM_PRODUCT, role: 'AGENT' }, { productId: TO_PRODUCT, role: 'AGENT' }], teamIds: [FROM_DESK] };

    it('shows on the origin the number of the ticket it was moved to, and its id only to whoever reads that ticket', async () => {
      const { ticketId, number } = expectOk(await run());
      expect((await agentView(ada, originId)).movedTo).toEqual({ number, ticketId: null });
      expect((await agentView(both, originId)).movedTo).toEqual({ number, ticketId });
    });

    it('shows on the new ticket where it was moved from, the copied messages with what they copy, and their files COPYING', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const view = await agentView(grace, ticketId);
      expect(view.origin).toEqual({ kind: 'MOVE', number: 'ABC-77', ticketId: null });
      expect(view.movedTo).toBeUndefined();
      const copies = view.messages.filter((message) => message.copiedFrom !== undefined);
      expect(copies.map((message) => message.copiedFrom)).toEqual([question, note, sentReply, later].map(() => ({ number: 'ABC-77', ticketId: null, messageId: null })));
      expect(copies.flatMap((message) => message.attachments.map((file) => file.copying))).toEqual([true, true]);
      expect(view.messages.filter((message) => message.copiedFrom === undefined)).toHaveLength(1); // the note of the reason is no copy

      const reading = await agentView(both, ticketId);
      expect(reading.origin).toEqual({ kind: 'MOVE', number: 'ABC-77', ticketId: originId });
      expect(reading.messages.flatMap((message) => (message.copiedFrom === undefined ? [] : [message.copiedFrom.messageId]))).toEqual([question.id, note.id, sentReply.id, later.id]);
    });

    it('never tells the customer of the copies nor of the move: no origin, no copied mark, no file still being copied (golden rule 2)', async () => {
      const { ticketId } = expectOk(await run({ noteIds: [note.id] }));
      const view = expectOk(await reader().execute({ actor: { ...customer, productId: TO_PRODUCT }, ticketId }));
      expect(view.viewer).toBe('CONTACT');
      expect(JSON.stringify(view)).not.toMatch(/copiedFrom|copying|origin|movedTo|ABC-77/);
      expect(view.messages.flatMap((message) => message.attachments)).toEqual([]);
      expect(view.messages.map((message) => message.body)).toEqual(['My invoice of October is wrong', 'We are looking into it', 'Any news? Call me on +56 9 8765 4321']);
    });
  });

  describe('a ticket that entered through a product group (ADR-0116 §13)', () => {
    const entry = { groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' };

    it('moves to a product that is a member of the ticket\'s group now, and the new ticket inherits the group, the alias and its label', async () => {
      groups.add(GROUP, FROM_PRODUCT, TO_PRODUCT);
      await putOrigin(entry);
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).entry).toEqual(entry);
      expect((await ticket(originId)).entry).toEqual(entry);
    });

    it.each([
      ['a product outside every group', () => groups.add(GROUP, FROM_PRODUCT)],
      ['a member of another group of the origin\'s product only', () => { groups.add(GROUP, FROM_PRODUCT); groups.add(OTHER_GROUP, FROM_PRODUCT, TO_PRODUCT); }],
      ['a product that left the group', () => { groups.add(GROUP, FROM_PRODUCT, TO_PRODUCT); groups.remove(GROUP, TO_PRODUCT); }],
    ])('refuses %s with PRODUCT_NOT_IN_TICKET_GROUP, writing nothing and spending no number', async (_, arrange) => {
      arrange();
      await putOrigin(entry);
      const refused = expectErr(await run(), ProductNotInTicketGroupError);
      expect(refused.message).not.toContain(TO_PRODUCT);
      await nothingWritten();
      expect((await ticket(originId)).entry).toEqual(entry); // it keeps its group
      groups.add(GROUP, TO_PRODUCT);
      expect(expectOk(await run()).number).toBe('IBU-1');
    });

    it('answers 404 and 403 first: whoever does not see the ticket, or may not move it, learns nothing of its group', async () => {
      await putOrigin(entry);
      expectErr(await run({ actor: agent(LINUS, 'AGENT', [], TO_PRODUCT) }), TicketNotFoundError);
      expectErr(await run({ actor: agent(GRACE, 'SUPERVISOR', []) }), TicketMoveNotAllowedError);
      expect(groups.asked).toEqual([]);
    });

    it('asks no group for a ticket that did not enter through one: it moves as today', async () => {
      expectOk(await run());
      expect(groups.asked).toEqual([]);
    });
  });
});
