import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  aCustomField,
  FakeContactDirectory,
  FakeCustomFieldFormDirectory,
  FakeProductExistenceDirectory,
  FakeProductIntakeDirectory,
  FakeProductMailboxDirectory,
  FakeSlaTermsDirectory,
  FakeStatusDirectory,
  FakeTopicDirectory,
  slaKeeper,
} from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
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
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InvalidTicketDataError,
  ProductNotAcceptingTicketsError,
  ProductNotInTicketGroupError,
  SplitNotAllowedError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TicketNotMovableError,
  TopicNotAvailableError,
} from '../../domain/ticketing.errors.js';
import { COPY_MOVED_ATTACHMENTS_TASK } from '../move-ticket-to-product.js';
import { GetTicket } from '../get-ticket.js';
import { SplitTicket } from '../split-ticket.js';
import type { SplitTicketCommand } from '../split-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const FROM_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TO_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const NO_TICKETS_PRODUCT = '00000000-0000-7000-8000-0000000000cc';
const FOREIGN_PRODUCT = '00000000-0000-7000-8000-0000000000dd';
const FROM_DESK = '00000000-0000-7000-8000-0000000000b1';
const TO_DESK = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const FROM_NEW = '00000000-0000-7000-8000-0000000000c2';
const TO_NEW = '00000000-0000-7000-8000-0000000000c3';
const TOPIC = '00000000-0000-7000-8000-0000000000c4';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const REASON = 'Canary reason: the customer asks about the other product';
const GROUP = '00000000-0000-7000-8000-0000000000d1';
const ALIAS = '00000000-0000-7000-8000-0000000000d3';
const SECRET_BODY = 'Also, the other app crashes. Call me on +56 9 8765 4321';

const agent = (agentId: string, role: ProductRole, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: [{ productId: FROM_PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [FROM_DESK]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: FROM_PRODUCT, companyScope: false };

/** ADR-0095 §10: splitting a customer message into ANOTHER product opens the new ticket there directly; the original is untouched. */
describe('SplitTicket to another product (ADR-0095 §10)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let products: FakeProductExistenceDirectory;
  let intake: FakeProductIntakeDirectory;
  let topics: FakeTopicDirectory;
  let mailboxes: FakeProductMailboxDirectory;
  let scheduler: InMemoryScheduler;
  let conversations: InMemoryEmailConversationRepository;
  let groups: InMemoryGroupMembershipDirectory;
  let customFields: FakeCustomFieldFormDirectory;
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let contexts: DefaultDomainContextFactory;
  let split: SplitTicket;
  let originId: string;
  let second: Message; // the later PUBLIC message of the customer, with a file: the other problem
  const SPLIT_AT = new Date('2026-11-14T12:00:00.000Z');

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-11-10T09:00:00.000Z'));
    ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    products = new FakeProductExistenceDirectory();
    products.add(FROM_PRODUCT, TO_PRODUCT, NO_TICKETS_PRODUCT);
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: FROM_PRODUCT, prefix: 'ABC', ownerTeamId: FROM_DESK, statusId: FROM_NEW, workflowVersion: 2 });
    intake.offer({ productId: TO_PRODUCT, prefix: 'IBU', ownerTeamId: TO_DESK, statusId: TO_NEW, workflowVersion: 9 });
    topics = new FakeTopicDirectory();
    topics.allow(TO_PRODUCT, TOPIC);
    mailboxes = new FakeProductMailboxDirectory();
    mailboxes.connect(TO_PRODUCT);
    scheduler = new InMemoryScheduler(ids);
    conversations = new InMemoryEmailConversationRepository();
    groups = new InMemoryGroupMembershipDirectory();
    customFields = new FakeCustomFieldFormDirectory();
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null });
    split = new SplitTicket(tickets, messages, new TicketAccessPolicy(), intake, new InMemoryTicketNumberSequence(), contacts, new InMemoryUnitOfWork(), contexts, slaKeeper(new FakeSlaTermsDirectory()), {
      products,
      topics,
      mailboxes,
      attachments,
      scheduler,
      conversations,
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
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId,
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    originId = opened.id;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'OPEN', workflowVersion: 2 }, tagIds: [TOPIC] })));
    const question = expectOk(Message.openingMessage({ id: firstMessageId, ticketId: originId, contactId: JANE, body: 'My invoice is wrong' }, ctx));
    clock.advance({ minutes: 5 });
    second = expectOk(Message.customerMessage({ ticketId: originId, productId: FROM_PRODUCT, contactId: JANE, body: SECRET_BODY, attachmentIds: [FILE] }, contexts.create({ actor: customer })));
    for (const message of [question, second]) expectOk(await messages.save(message));
    const file = { type: 'pdf', size: 2048, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN } as const;
    await attachments.add(expectOk(Attachment.received({ id: FILE, ticketId: originId, messageId: second.id, contactId: JANE, filename: 'crash Jane.pdf', ...file, receivedAt: clock.now(), derived: false }, AttachmentLimits.DEFAULTS)));
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
    clock.advance({ milliseconds: SPLIT_AT.getTime() - clock.now().getTime() });
  });

  /** The command with `override` on top; a field overridden with `undefined` is left out. */
  const run = (override: { readonly [K in keyof SplitTicketCommand]?: SplitTicketCommand[K] | undefined } = {}) => {
    const command = { actor: ada, ticketId: originId, messageId: second.id, productId: TO_PRODUCT, reason: REASON, ...override };
    return split.execute(Object.fromEntries(Object.entries(command).filter(([, value]) => value !== undefined)) as unknown as SplitTicketCommand);
  };
  const ticket = async (id: string) => (await tickets.findById(id)).unwrap();
  const putOrigin = async (override: Partial<TicketSnapshot>): Promise<void> => {
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await ticket(originId)).toSnapshot(), ...override })));
    tickets.outbox.length = 0;
  };
  const nothingWritten = (): void => expect([tickets.outbox, messages.outbox, scheduler.tasks]).toEqual([[], [], []]);

  describe('what it makes', () => {
    it('opens the new ticket in the destination: its number, help desk, NEW status, workflow and the active topic; same contact and source; origin SPLIT; no tags or assignee', async () => {
      const result = expectOk(await run({ topicId: TOPIC }));
      expect(result).toEqual({ ticketId: expect.any(String), number: 'IBU-1', created: true });
      expect((await ticket(result.ticketId)).toSnapshot()).toMatchObject({
        number: 'IBU-1',
        productId: TO_PRODUCT,
        ownerTeamId: TO_DESK,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: TO_NEW, statusCategory: 'NEW', workflowVersion: 9 },
        topicId: TOPIC,
        tagIds: [],
        source: 'API',
        contactId: JANE,
        origin: { kind: 'SPLIT', ticketId: originId, messageId: second.id },
        createdAt: SPLIT_AT,
        firstResponseAt: null,
        messageCount: 2, // the copy and the note of the reason
      });
    });

    it('copies the chosen message as its only customer message, with its file COPYING and one copy task; the reason is an INTERNAL note of the agent in both tickets', async () => {
      const { ticketId } = expectOk(await run());
      const thread = (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot());
      expect(thread).toHaveLength(2);
      const [copy, note] = [thread.find((message) => message.visibility === 'PUBLIC'), thread.find((message) => message.visibility === 'INTERNAL')];
      expect(copy).toMatchObject({ body: SECRET_BODY, author: { type: 'CONTACT', id: JANE }, copiedFrom: { ticketId: originId, messageId: second.id } });
      expect(copy?.attachmentIds).toHaveLength(1);
      expect(copy?.attachmentIds[0]).not.toBe(FILE);
      expect(note).toMatchObject({ body: REASON, author: { type: 'AGENT', id: ADA } });
      const fileCopy = (await attachments.findById(copy?.attachmentIds[0] as string)).unwrap().toSnapshot();
      expect(fileCopy).toMatchObject({ ticketId, messageId: copy?.id, state: AttachmentState.COPYING });
      expect(scheduler.tasks).toEqual([
        expect.objectContaining({ type: COPY_MOVED_ATTACHMENTS_TASK, runAt: SPLIT_AT, payload: { fromTicketId: originId, toTicketId: ticketId, copies: [{ sourceAttachmentId: FILE, attachmentId: fileCopy.id, messageId: copy?.id }] } }),
      ]);
      const originNotes = (await messages.findByTicket(originId)).filter((message) => message.visibility === 'INTERNAL').map((message) => message.toSnapshot());
      expect(originNotes).toEqual([expect.objectContaining({ body: REASON, author: { type: 'AGENT', id: ADA } })]);
    });

    it('leaves the original alive in its product (one note more), never MOVED, and announces ticket-opened only, with the destination and ids only', async () => {
      const { ticketId } = expectOk(await run());
      const origin = (await ticket(originId)).toSnapshot();
      expect(origin).toMatchObject({ productId: FROM_PRODUCT, state: { type: 'PRODUCT', statusCategory: 'OPEN' }, messageCount: 2 }); // the fixture counts its opening message only
      const types = tickets.outbox.map((event) => event.type);
      expect(types).toEqual(['ticketing.ticket-opened']);
      // The product of the original tells the destination's rules a split from another product apart (ADR-0095 section 10, «Aviso al dividir»).
      expect(tickets.outbox[0]).toMatchObject({ payload: { ticketId, productId: TO_PRODUCT, originKind: 'SPLIT', originTicketId: originId, originMessageId: second.id, originProductId: FROM_PRODUCT } });
      const text = JSON.stringify([tickets.outbox, messages.outbox, scheduler.tasks]);
      for (const secret of [REASON, SECRET_BODY, 'Jane', 'crash']) expect(text).not.toContain(secret);
    });

    it('freezes the new one at its end when the original will be (ADR-0191 §5)', async () => {
      await putOrigin({ freezesAtEnd: true });
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).freezesAtEnd).toBe(true);
    });

    it('splits a SOLVED original too: the other refusals of a move do not apply', async () => {
      await putOrigin({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 2 } });
      expect(expectOk(await run()).created).toBe(true);
    });

    it('is idempotent per ticket and message, whatever product the first split went to', async () => {
      const first = expectOk(await run());
      tickets.outbox.length = 0;
      messages.outbox.length = 0;
      scheduler.tasks.length = 0;
      expect(expectOk(await run())).toEqual({ ...first, created: false });
      expect(expectOk(await run({ productId: FROM_PRODUCT }))).toEqual({ ...first, created: false });
      nothingWritten();
    });

    it('answers the earlier ticket to a retry that names another product without a reason: the lookup comes before the reason check', async () => {
      const first = expectOk(await run());
      tickets.outbox.length = 0;
      messages.outbox.length = 0;
      scheduler.tasks.length = 0;
      expect(expectOk(await run({ reason: undefined }))).toEqual({ ...first, created: false });
      nothingWritten();
    });

    it('copies the e-mail conversation of the original (participants and sender check, no threads), as a move does', async () => {
      await putOrigin({ source: 'EMAIL' });
      expectOk(await conversations.save(EmailConversation.start({ ticketId: originId, participants: ['boss@acme.example.com'], senderAuthenticated: true, thread: { mailboxId: '00000000-0000-7000-8000-0000000000f9', threadId: 'thread-1' } })));
      const { ticketId } = expectOk(await run());
      expect((await conversations.findByTicket(ticketId)).unwrap().toSnapshot()).toEqual({ id: ticketId, version: 1, participants: ['boss@acme.example.com'], awaitingFirstReply: [], senderAuthenticated: true, threads: [] });
    });

    it('is today\'s split with the original\'s own product: no reason needed, no note, no file, in that product', async () => {
      const result = expectOk(await run({ productId: FROM_PRODUCT, reason: undefined }));
      expect(result.number).toBe('ABC-1');
      expect((await messages.findByTicket(result.ticketId)).map((message) => message.visibility)).toEqual(['PUBLIC']);
      expect(scheduler.tasks).toEqual([]);
      expect((await ticket(originId)).toSnapshot().messageCount).toBe(1); // untouched
      expect(tickets.outbox[0]?.payload).not.toHaveProperty('originProductId');
    });
  });

  describe('the custom field values (ADR-0118 §11, Q10)', () => {
    const [PROJECT, SITE, TO_PROJECT, TO_SITE] = ['00000000-0000-7000-8000-00000000f001', '00000000-0000-7000-8000-00000000f002', '00000000-0000-7000-8000-00000000f005', '00000000-0000-7000-8000-00000000f006'];
    const VALUES = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Canary obra' },
      { fieldId: SITE, key: 'workSite', fill: 'MANUAL', value: 'prj_456', label: 'Obra Las Condes' }, // written before phase 3: no type
    ] as const;
    const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: null }, browser: 'Chrome 131', os: null, viewport: null, language: 'es-CL', widgetVersion: null };

    it('carries the values the destination takes like a move does, and never the system context; the original keeps all of them', async () => {
      customFields.define(FROM_PRODUCT, [aCustomField({ id: PROJECT, key: 'project' }), aCustomField({ id: SITE, key: 'workSite', type: 'SELECT', source: 'HOST' })]);
      customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PROJECT, key: 'project', fill: 'SUGGESTED' }), aCustomField({ id: TO_SITE, key: 'workSite', type: 'SELECT', source: 'HOST' })]);
      await putOrigin({ customFields: VALUES.map((v) => ({ ...v })), systemContext });
      const { ticketId } = expectOk(await run());
      const made = await ticket(ticketId);
      expect(made.customFields).toEqual([{ fieldId: TO_SITE, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Obra Las Condes' }]);
      expect(made.systemContext).toBeNull();
      expect((await ticket(originId)).customFields).toEqual(VALUES);
      expect(JSON.stringify([...tickets.outbox, ...messages.outbox])).not.toContain('Canary obra');
    });
  });

  // ADR-0143 §9: a split to another product inherits the files of a FILE field as copies, as a move does.
  it('gives the new ticket copies of the files of a FILE field that fit the destination field, in it with no message and COPYING; the original keeps its own', async () => {
    const [PLANS, TO_PLANS, ONLY, DOC] = [1, 2, 3, 4].map((n) => `00000000-0000-7000-8000-00000000e1${String(n).padStart(2, '0')}`) as [string, string, string, string];
    customFields.define(FROM_PRODUCT, [aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 5 })]);
    customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'FILE', maxFiles: 5, accepts: ['PDF'] })]);
    for (const [id, type] of [[ONLY, 'pdf'], [DOC, 'docx']] as const) {
      const row = expectOk(Attachment.received({ id, ticketId: originId, messageId: second.id, contactId: JANE, filename: `${type}.${type}`, type, size: 10, sha256: 'b'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: clock.now(), derived: false }, AttachmentLimits.DEFAULTS));
      await attachments.add(Attachment.fromSnapshot({ ...row.toSnapshot(), messageId: null, customFieldId: PLANS }));
    }
    await putOrigin({ customFields: [{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [ONLY, DOC] }] });
    const { ticketId } = expectOk(await run());
    const copyIds = (await ticket(ticketId)).customFields.find((v) => v.key === 'plans')?.value as string[];
    expect(copyIds).toHaveLength(1);
    expect(copyIds).not.toContain(ONLY);
    expect((await attachments.findById(copyIds[0] as string)).unwrap().toSnapshot()).toMatchObject({ ticketId, messageId: null, customFieldId: TO_PLANS, state: AttachmentState.COPYING });
    expect(scheduler.tasks.flatMap((task) => (task.payload as { copies: unknown[] }).copies)).toContainEqual({ sourceAttachmentId: ONLY, attachmentId: copyIds[0], messageId: null });
    expect((await ticket(originId)).customFields).toEqual([{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [ONLY, DOC] }]);
    expect((await attachments.findById(ONLY)).unwrap().customFieldId).toBe(PLANS);
  });

  it('copies no file the value names whose row is in no field of the original (an internal note file), as a move does', async () => {
    const [PLANS, TO_PLANS, IN_FIELD, OF_NOTE] = [1, 2, 3, 4].map((n) => `00000000-0000-7000-8000-00000000e2${String(n).padStart(2, '0')}`) as [string, string, string, string];
    customFields.define(FROM_PRODUCT, [aCustomField({ id: PLANS, key: 'plans', type: 'FILE', maxFiles: 5 })]);
    customFields.define(TO_PRODUCT, [aCustomField({ id: TO_PLANS, key: 'plans', type: 'FILE', maxFiles: 5 })]);
    for (const [id, customFieldId] of [[IN_FIELD, PLANS], [OF_NOTE, undefined]] as const) {
      const row = expectOk(Attachment.received({ id, ticketId: originId, messageId: second.id, contactId: JANE, filename: `${id.slice(-3)}.pdf`, type: 'pdf', size: 10, sha256: 'b'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: clock.now(), derived: false }, AttachmentLimits.DEFAULTS));
      await attachments.add(Attachment.fromSnapshot({ ...row.toSnapshot(), messageId: null, ...(customFieldId === undefined ? {} : { customFieldId }) }));
    }
    await putOrigin({ customFields: [{ fieldId: PLANS, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [OF_NOTE, IN_FIELD] }] });
    const { ticketId } = expectOk(await run());
    const copyIds = (await ticket(ticketId)).customFields.find((v) => v.key === 'plans')?.value as string[];
    expect(copyIds).toHaveLength(1);
    expect((await attachments.findById(copyIds[0] as string)).unwrap().toSnapshot()).toMatchObject({ filename: `${IN_FIELD.slice(-3)}.pdf`, customFieldId: TO_PLANS });
    expect(scheduler.tasks.flatMap((task) => (task.payload as { copies: { sourceAttachmentId: string }[] }).copies.map((c) => c.sourceAttachmentId))).not.toContain(OF_NOTE);
  });

  describe('who and where', () => {
    it('is the owner help desk\'s, at least AGENT: a SUPERVISOR outside it gets SPLIT_NOT_ALLOWED, though it may split within the product', async () => {
      const supervisor = agent(GRACE, 'SUPERVISOR', []);
      expectErr(await run({ actor: supervisor }), SplitNotAllowedError);
      nothingWritten();
      expect(expectOk(await run({ actor: supervisor, productId: FROM_PRODUCT, reason: undefined })).created).toBe(true);
    });

    it('tells whoever does not see the ticket that it does not exist', async () => {
      const outsider: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [{ productId: TO_PRODUCT, role: 'AGENT' }], teamIds: [TO_DESK] };
      expectErr(await run({ actor: outsider }), TicketNotFoundError);
    });

    it('refuses a destination outside the organization (not found), one that takes no tickets, and a topic that is not an active one of it, writing nothing', async () => {
      expectErr(await run({ productId: FOREIGN_PRODUCT }), ProductNotFoundError);
      expectErr(await run({ productId: NO_TICKETS_PRODUCT }), ProductNotAcceptingTicketsError);
      expectErr(await run({ topicId: '00000000-0000-7000-8000-0000000000c5' }), TopicNotAvailableError);
      nothingWritten();
    });

    it('refuses an e-mail ticket to a destination without a usable mailbox (DESTINATION_HAS_NO_MAILBOX), and splits it once there is one', async () => {
      await putOrigin({ source: 'EMAIL' });
      mailboxes.disconnect(TO_PRODUCT);
      const refused = expectErr(await run(), TicketNotMovableError);
      expect(refused).toMatchObject({ reason: 'DESTINATION_HAS_NO_MAILBOX' });
      nothingWritten();
      mailboxes.connect(TO_PRODUCT);
      expect(expectOk(await run()).created).toBe(true);
    });

    it('needs a reason of 1 to 2000 characters with another product, and ids that are ids, never echoing them', async () => {
      for (const override of [{ reason: undefined }, { reason: '   ' }, { reason: 'x'.repeat(2001) }]) {
        expect(expectErr(await run(override), InvalidTicketDataError)).toMatchObject({ field: 'reason' });
      }
      expect(expectErr(await run({ productId: 'Jane Doe' }), InvalidTicketDataError)).toMatchObject({ field: 'productId' });
      expect(expectErr(await run({ topicId: 'Jane Doe' }), InvalidTicketDataError)).toMatchObject({ field: 'topicId' });
      nothingWritten();
    });

    it('refuses a CLOSED original with another product: the note of the reason cannot be added to an immutable ticket', async () => {
      await putOrigin({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 2 } });
      expectErr(await run(), TicketNotModifiableError);
      nothingWritten();
    });
  });

  // ADR-0095 §10 (T8): «Dividido a IBU-1» on the original's message and «Dividido desde ABC-77» on the new ticket, ids only for whoever reads the other ticket.
  describe('the views of the two tickets', () => {
    const reader = () => {
      const statuses = new FakeStatusDirectory();
      statuses.set(FROM_PRODUCT, STATUS, 'OPEN');
      statuses.set(TO_PRODUCT, TO_NEW, 'NEW');
      return new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments, undefined, undefined, undefined, undefined, undefined, undefined, undefined, tickets);
    };
    const agentView = async (actor: ActorRef, ticketId: string) => {
      const view = expectOk(await reader().execute({ actor, ticketId }));
      if (view.viewer !== 'AGENT') throw new Error("an agent reads the agents' view");
      return view;
    };
    const grace: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [{ productId: TO_PRODUCT, role: 'AGENT' }], teamIds: [TO_DESK] };
    const both: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: FROM_PRODUCT, role: 'AGENT' }, { productId: TO_PRODUCT, role: 'AGENT' }], teamIds: [FROM_DESK] };

    it('marks the split message of the original with the new ticket, whose id only a reader of it gets; the original has no origin', async () => {
      const { ticketId, number } = expectOk(await run());
      const view = await agentView(ada, originId);
      expect(view.messages.find((message) => message.id === second.id)?.splitTo).toEqual({ number, ticketId: null });
      expect(view.messages.filter((message) => message.splitTo !== undefined)).toHaveLength(1);
      expect(view.origin).toBeUndefined();
      expect((await agentView(both, originId)).messages.find((message) => message.id === second.id)?.splitTo).toEqual({ number, ticketId });
    });

    it('shows on the new ticket where it was split from, and its copied message with what it copies and its file COPYING', async () => {
      const { ticketId } = expectOk(await run());
      const view = await agentView(grace, ticketId);
      expect(view.origin).toEqual({ kind: 'SPLIT', number: 'ABC-77', ticketId: null });
      const copy = view.messages.find((message) => message.visibility === 'PUBLIC');
      expect(copy?.copiedFrom).toEqual({ number: 'ABC-77', ticketId: null, messageId: null });
      expect(copy?.attachments.map((file) => file.copying)).toEqual([true]);
      expect((await agentView(both, ticketId)).messages.find((message) => message.visibility === 'PUBLIC')?.copiedFrom).toEqual({ number: 'ABC-77', ticketId: originId, messageId: second.id });
    });
  });

  describe('a ticket that entered through a product group (ADR-0116 §13)', () => {
    const entry = { groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' };

    it('splits into a product that is a member of the ticket\'s group now, and the new ticket inherits the group, the alias and its label', async () => {
      groups.add(GROUP, FROM_PRODUCT, TO_PRODUCT);
      await putOrigin(entry);
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).entry).toEqual(entry);
    });

    it('splits within its own product as today, whatever the group, and the new ticket inherits the group, the alias and its label', async () => {
      await putOrigin(entry);
      const { ticketId, number } = expectOk(await run({ productId: FROM_PRODUCT, reason: undefined }));
      expect(number).toBe('ABC-1');
      expect((await ticket(ticketId)).entry).toEqual(entry);
      expect(groups.asked).toEqual([]);
    });

    it.each([
      ['a product outside the group', () => groups.add(GROUP, FROM_PRODUCT)],
      ['a product that left the group', () => { groups.add(GROUP, FROM_PRODUCT, TO_PRODUCT); groups.remove(GROUP, TO_PRODUCT); }],
    ])('refuses %s with PRODUCT_NOT_IN_TICKET_GROUP, writing nothing', async (_, arrange) => {
      arrange();
      await putOrigin(entry);
      const refused = expectErr(await run(), ProductNotInTicketGroupError);
      expect(refused.message).not.toContain(TO_PRODUCT);
      nothingWritten();
      expect((await ticket(originId)).toSnapshot().messageCount).toBe(1); // untouched: no note of the reason
    });

    it('asks no group for a ticket that did not enter through one: it splits as today, and the new ticket has no group', async () => {
      const { ticketId } = expectOk(await run());
      expect((await ticket(ticketId)).entry).toBeNull();
      expect(groups.asked).toEqual([]);
    });
  });
});
