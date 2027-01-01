import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeContactDirectory, FakeCustomFieldFormDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeTopicDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryOriginTicketReader } from '../../../../test/in-memory/in-memory-origin-ticket.reader.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ValidationFailedError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { INTERNAL_REQUEST_OPENED } from '../../domain/ticket-dependency.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InternalRequestTargetNotAvailableError,
  InvalidTicketDataError,
  OpenTicketNotAllowedError,
  RequesterConflictError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TopicNotAvailableError,
} from '../../domain/ticketing.errors.js';
import { GetTicket } from '../get-ticket.js';
import { COPY_MOVED_ATTACHMENTS_TASK } from '../move-ticket-to-product.js';
import { OpenInternalRequest } from '../open-internal-request.js';
import type { OpenInternalRequestCommand } from '../open-internal-request.js';
import { OriginCustomers } from '../origin-customers.js';
import type { RequesterClaims } from '../ports/contact.directory.js';
import type { InternalRequestTargetDirectory } from '../ports/internal-request-target.directory.js';
import type { RequesterAgentDirectory } from '../ports/requester-agent.directory.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const NOT_RECEIVING = '00000000-0000-7000-8000-0000000000cc';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TI_DESK = '00000000-0000-7000-8000-0000000000b2';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c1';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c2';
const TI_NEW = '00000000-0000-7000-8000-0000000000c3';
const TI_TOPIC = '00000000-0000-7000-8000-0000000000d1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const OUTSIDER = '00000000-0000-7000-8000-0000000000e3';
const ADA_EMAIL = 'ada@org.example.com';
const CUSTOMER_EMAIL = 'jane.canary@acme.example.com';
const CUSTOMER_BODY = 'Canary: my card ends in 4242, call me on +56 9 8765 4321';
const CUSTOMER_NOTE = 'Canary internal note: possible duplicated charge';
const DESCRIPTION = 'The VPN of the billing office is down since 9:00';
const SENT_REPLY = 'We are checking the VPN with TI';
const LATER_BODY = 'Any news? Still down';
const RULE = '00000000-0000-7000-8000-0000000000f1';
const FILE = '00000000-0000-7000-8000-0000000000f2';
const NOTE_FILE = '00000000-0000-7000-8000-0000000000f3';
const OPENED_AT = new Date('2026-11-12T12:00:00.000Z');
const REQUESTED_AT = new Date('2026-11-12T14:00:00.000Z');

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: ORIGIN_PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [HELP_DESK]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: ORIGIN_PRODUCT, companyScope: false };

class FakeTargets implements InternalRequestTargetDirectory {
  readonly receiving = new Set<string>([TI]);
  receivesInternalRequests(productId: string): Promise<boolean> {
    return Promise.resolve(this.receiving.has(productId));
  }
}

class FakeRequesters implements RequesterAgentDirectory {
  readonly agents = new Map<string, RequesterClaims>([[ADA, { email: ADA_EMAIL, displayName: 'Ada Lovelace' }]]);
  requesterOf(agentId: string): Promise<Option<RequesterClaims>> {
    const found = this.agents.get(agentId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** A unit of work that says whether a callback runs inside it: the contact must be resolved before the transaction (ADR-0032). */
class WatchedUnitOfWork implements UnitOfWork {
  inside = false;
  private readonly inner = new InMemoryUnitOfWork();
  async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    this.inside = true;
    try {
      return await this.inner.run(work);
    } finally {
      this.inside = false;
    }
  }
  afterCommit(callback: () => void): void {
    this.inner.afterCommit(callback);
  }
}

describe('OpenInternalRequest (ADR-0110 §2: a ticket in another product, opened from a ticket and depending on it)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let scheduler: InMemoryScheduler;
  let customFields: FakeCustomFieldFormDirectory;
  let question: Message;
  let note: Message;
  let sentReply: Message;
  let later: Message;
  let dependencies: InMemoryTicketDependencyRepository;
  let statuses: FakeStatusDirectory;
  let targets: FakeTargets;
  let intake: FakeProductIntakeDirectory;
  let topics: FakeTopicDirectory;
  let requesters: FakeRequesters;
  let contacts: FakeContactDirectory;
  let numbers: InMemoryTicketNumberSequence;
  let unitOfWork: WatchedUnitOfWork;
  let resolvedInside: boolean[];
  let contexts: DefaultDomainContextFactory;
  let ids: FakeIdGenerator;
  let useCase: OpenInternalRequest;
  let originId: string;

  beforeEach(async () => {
    const clock = new FakeClock(OPENED_AT);
    ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    scheduler = new InMemoryScheduler(ids);
    customFields = new FakeCustomFieldFormDirectory();
    dependencies = new InMemoryTicketDependencyRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(ORIGIN_PRODUCT, OPEN_STATUS, StatusCategory.OPEN);
    statuses.set(ORIGIN_PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
    statuses.set(TI, TI_NEW, StatusCategory.NEW);
    targets = new FakeTargets();
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: TI, prefix: 'TI', ownerTeamId: TI_DESK, statusId: TI_NEW, workflowVersion: 2 });
    intake.offer({ productId: NOT_RECEIVING, prefix: 'NRC', ownerTeamId: TI_DESK, statusId: TI_NEW, workflowVersion: 1 });
    topics = new FakeTopicDirectory();
    topics.allow(TI, TI_TOPIC);
    requesters = new FakeRequesters();
    contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Canary', email: CUSTOMER_EMAIL, companyId: null });
    unitOfWork = new WatchedUnitOfWork();
    resolvedInside = [];
    const resolve = contacts.resolve.bind(contacts);
    contacts.resolve = (command) => {
      resolvedInside.push(unitOfWork.inside);
      return resolve(command);
    };
    numbers = new InMemoryTicketNumberSequence();
    useCase = new OpenInternalRequest({ tickets, messages, dependencies, access: new TicketAccessPolicy(), statuses, targets, intake, topics, requesters, contacts, numbers, unitOfWork, contexts, sla: slaKeeper(), attachments, scheduler, customFields });

    // The origin ticket: a customer's, with a public message and an internal note that must never travel.
    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ids.next();
    const origin = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IMP', 214)),
          productId: ORIGIN_PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: OPEN_STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Canary', email: CUSTOMER_EMAIL, companyId: null },
          firstMessageId,
          firstMessageBody: CUSTOMER_BODY,
          subject: 'Canary subject of the customer',
        },
        ctx,
      ),
    );
    originId = origin.id;
    expectOk(await tickets.save(origin));
    // Its thread: the question (with a file), a note of Ada (with a file), a reply that left, one that failed, one still scheduled, a rule's note and a later message.
    question = expectOk(Message.openingMessage({ id: firstMessageId, ticketId: originId, contactId: JANE, body: CUSTOMER_BODY, attachmentIds: [FILE] }, ctx));
    clock.advance({ minutes: 5 });
    note = expectOk(Message.internalNote({ ticketId: originId, productId: ORIGIN_PRODUCT, agentId: ADA, body: CUSTOMER_NOTE, attachmentIds: [NOTE_FILE] }, contexts.create({ actor: ada })));
    clock.advance({ minutes: 5 });
    sentReply = expectOk(Message.scheduleReply({ ticketId: originId, productId: ORIGIN_PRODUCT, agentId: ADA, body: SENT_REPLY, signature: null, senderName: 'Ada', sendAt: clock.now() }, contexts.create({ actor: ada })));
    expectOk(sentReply.startSending());
    expectOk(sentReply.markDelivered(contexts.create({ actor: ada })));
    clock.advance({ minutes: 5 });
    const failedReply = expectOk(Message.scheduleReply({ ticketId: originId, productId: ORIGIN_PRODUCT, agentId: ADA, body: 'Canary failed reply', signature: null, senderName: 'Ada', sendAt: clock.now() }, contexts.create({ actor: ada })));
    expectOk(failedReply.startSending());
    expectOk(failedReply.markFailed('RETRIES_EXHAUSTED', contexts.create({ actor: ada })));
    const ruleNote = expectOk(Message.automationNote({ ticketId: originId, productId: ORIGIN_PRODUCT, ruleId: RULE, body: 'Canary rule note' }, contexts.create({ actor: ada })));
    clock.advance({ minutes: 5 });
    later = expectOk(Message.customerMessage({ ticketId: originId, productId: ORIGIN_PRODUCT, contactId: JANE, body: LATER_BODY }, contexts.create({ actor: customer })));
    clock.advance({ minutes: 5 });
    const scheduled = expectOk(Message.scheduleReply({ ticketId: originId, productId: ORIGIN_PRODUCT, agentId: ADA, body: 'Canary scheduled reply', signature: null, senderName: 'Ada', sendAt: new Date(REQUESTED_AT.getTime() + 60_000) }, contexts.create({ actor: ada })));
    for (const message of [question, note, sentReply, failedReply, ruleNote, later, scheduled]) expectOk(await messages.save(message));
    const fileOf = { type: 'pdf', size: 2048, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN } as const;
    await attachments.add(expectOk(Attachment.received({ id: FILE, ticketId: originId, messageId: question.id, contactId: JANE, filename: 'Factura Jane.pdf', ...fileOf, receivedAt: OPENED_AT, derived: false }, AttachmentLimits.DEFAULTS)));
    const noteFile = expectOk(Attachment.upload({ id: NOTE_FILE, ticketId: originId, agentId: ADA, filename: 'captura.pdf', ...fileOf, uploadedAt: OPENED_AT }, AttachmentLimits.DEFAULTS));
    expectOk(noteFile.linkTo(note.id, { ticketId: originId, agentId: ADA }));
    await attachments.add(noteFile);
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
    clock.advance({ milliseconds: REQUESTED_AT.getTime() - clock.now().getTime() });
  });

  const command = (overrides: Partial<OpenInternalRequestCommand> = {}): OpenInternalRequestCommand => ({
    actor: ada,
    originTicketId: originId,
    targetProductId: TI,
    subject: 'VPN down',
    description: DESCRIPTION,
    ...overrides,
  });
  const writesNothing = (): void => {
    expect(tickets.outbox).toEqual([]);
    expect(messages.outbox).toEqual([]);
    expect(dependencies.all()).toEqual([]);
    expect(dependencies.outbox).toEqual([]);
    expect(scheduler.tasks).toEqual([]);
  };

  it('opens an INTERNAL ticket in the target product as any of its tickets, with the description as its first public message, and the dependency', async () => {
    const made = expectOk(await useCase.execute(command({ topicId: TI_TOPIC.toUpperCase() })));
    expect(made.number).toBe('TI-1');
    const ticket = (await tickets.findById(made.ticketId)).unwrap().toSnapshot();
    expect(ticket).toMatchObject({
      number: 'TI-1',
      productId: TI,
      ownerTeamId: TI_DESK,
      state: { type: 'PRODUCT', statusId: TI_NEW, statusCategory: 'NEW', workflowVersion: 2 },
      source: 'INTERNAL',
      topicId: TI_TOPIC,
      subject: 'VPN down',
      origin: null,
      messageCount: 4, // ADR-0125 §1: the three copies of the public conversation and the description
      assigneeId: null,
    });
    const thread = (await messages.findByTicket(made.ticketId)).map((m) => m.toSnapshot());
    expect(thread.at(-1)).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT' }, body: DESCRIPTION, writtenByAgentId: ADA }); // ADR-0110 §5: signed by the opener

    expect(dependencies.all().map(({ originTicketId, originProductId, dependentTicketId, dependentProductId, openedBy, resolvedAt }) => ({ originTicketId, originProductId, dependentTicketId, dependentProductId, openedBy, resolvedAt }))).toEqual([
      { originTicketId: originId, originProductId: ORIGIN_PRODUCT, dependentTicketId: made.ticketId, dependentProductId: TI, openedBy: ADA, resolvedAt: null },
    ]);
    expect(tickets.outbox.map((e) => e.type)).toContain('ticketing.ticket-opened');
    expect(dependencies.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
      [INTERNAL_REQUEST_OPENED, { originTicketId: originId, originProductId: ORIGIN_PRODUCT, dependentTicketId: made.ticketId, dependentProductId: TI }, { type: 'AGENT', id: ADA }],
    ]);
  });

  it("makes the opener's contact the requester: resolved by the agent's address BEFORE the unit of work, created when missing", async () => {
    const made = expectOk(await useCase.execute(command()));
    expect(contacts.resolveCalls.map((c) => [c.actor, c.requester])).toEqual([[ada, { email: ADA_EMAIL, displayName: 'Ada Lovelace' }]]);
    expect(resolvedInside).toEqual([false]);
    const ticket = (await tickets.findById(made.ticketId)).unwrap();
    expect(ticket.contactId).not.toBe(JANE);
    expect(ticket.toSnapshot().contact).toMatchObject({ email: ADA_EMAIL, displayName: 'Ada Lovelace' });
    const again = expectOk(await useCase.execute(command()));
    expect((await tickets.findById(again.ticketId)).unwrap().contactId).toBe(ticket.contactId); // the same contact the second time
  });

  describe('the context it copies (ADR-0125 §1, with the model of ADR-0095 §4)', () => {
    const threadOf = async (ticketId: string) => (await messages.findByTicket(ticketId)).map((m) => m.toSnapshot());

    it('copies the public conversation the customer saw, in its order and with its instants and authors, each saying where it comes from, then the description', async () => {
      const made = expectOk(await useCase.execute(command()));
      const thread = await threadOf(made.ticketId);
      expect(thread.map(({ visibility, author, body, createdAt, copiedFrom }) => ({ visibility, author, body, createdAt, copiedFrom }))).toEqual([
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: CUSTOMER_BODY, createdAt: question.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: question.id } },
        { visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: SENT_REPLY, createdAt: sentReply.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: sentReply.id } },
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: LATER_BODY, createdAt: later.toSnapshot().createdAt, copiedFrom: { ticketId: originId, messageId: later.id } },
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: expect.not.stringMatching(JANE) }, body: DESCRIPTION, createdAt: REQUESTED_AT, copiedFrom: undefined },
      ]);
      expect(thread.every((m) => m.reply === null)).toBe(true); // a copied reply has no delivery of its own (golden rule 4)
      expect((await tickets.findById(made.ticketId)).unwrap().toSnapshot()).toMatchObject({ lastMessageAt: REQUESTED_AT, firstResponseAt: null });
    });

    it('copies no note unless chosen, nor a failed, scheduled or rule message; a chosen note stays INTERNAL (golden rule 2)', async () => {
      const plain = expectOk(await useCase.execute(command()));
      expect((await threadOf(plain.ticketId)).map((m) => m.copiedFrom?.messageId)).toEqual([question.id, sentReply.id, later.id, undefined]);
      const withNote = expectOk(await useCase.execute(command({ noteIds: [note.id.toUpperCase()] })));
      const thread = await threadOf(withNote.ticketId);
      expect(thread.map((m) => [m.copiedFrom?.messageId, m.visibility])).toEqual([
        [question.id, 'PUBLIC'],
        [note.id, 'INTERNAL'],
        [sentReply.id, 'PUBLIC'],
        [later.id, 'PUBLIC'],
        [undefined, 'PUBLIC'],
      ]);
      expect(thread[1]).toMatchObject({ author: { type: 'AGENT', id: ADA }, body: CUSTOMER_NOTE });
      expect(JSON.stringify(thread)).not.toMatch(/Canary (failed reply|scheduled reply|rule note)/);
    });

    it.each([
      ['a customer message', () => [question.id]],
      ['a note of a rule', async () => [(await messages.findByTicket(originId)).find((m) => m.toSnapshot().author.type === 'AUTOMATION')?.id ?? '']],
      ['an id of no message of the ticket', () => ['00000000-0000-7000-8000-0000000000fd']],
      ['a value that is not an id', () => ['note-1']],
      ['more than 50 notes', () => Array.from({ length: 51 }, (_, n) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`)],
    ] as const)('refuses %s as a note to copy (VALIDATION_FAILED, field noteIds), naming no id, and writes nothing', async (_, noteIdsOf) => {
      const noteIds = await noteIdsOf();
      const refused = expectErr(await useCase.execute(command({ noteIds })), ValidationFailedError);
      expect([refused.code, refused.field]).toEqual(['VALIDATION_FAILED', 'noteIds']);
      expect(JSON.stringify(refused)).not.toContain(noteIds[0]);
      writesNothing();
      expect(contacts.resolveCalls).toEqual([]);
    });

    it('gives every copied file an id of its own, COPYING on the new ticket, and schedules ONE copy task with ids only, in the same unit of work', async () => {
      const { ticketId } = expectOk(await useCase.execute(command({ noteIds: [note.id] })));
      const [questionCopy, noteCopy] = await messages.findByTicket(ticketId);
      const [questionFile, noteFile] = [questionCopy?.attachmentIds[0], noteCopy?.attachmentIds[0]];
      expect([questionFile, noteFile].every((id) => id !== undefined && id !== FILE && id !== NOTE_FILE)).toBe(true);
      expect(scheduler.tasks).toEqual([
        expect.objectContaining({
          type: COPY_MOVED_ATTACHMENTS_TASK,
          runAt: REQUESTED_AT,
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
      expect(JSON.stringify(scheduler.tasks)).not.toMatch(/Jane|Canary|Factura/);
      const copies = await attachments.findByMessages([questionCopy?.id ?? '', noteCopy?.id ?? '']);
      expect(copies.map((file) => file.toSnapshot())).toEqual([
        expect.objectContaining({ id: questionFile, ticketId, messageId: questionCopy?.id, state: AttachmentState.COPYING, filename: 'Factura Jane.pdf' }),
        expect.objectContaining({ id: noteFile, ticketId, messageId: noteCopy?.id, state: AttachmentState.COPYING, filename: 'captura.pdf' }),
      ]);
      expect((await attachments.findByIds([FILE, NOTE_FILE])).map((file) => file.toSnapshot().state)).toEqual([AttachmentState.LINKED, AttachmentState.LINKED]); // the origin keeps its own
    });

    it('inherits the custom field values the target takes (ADR-0118 §11), and never the tags of the origin', async () => {
      const [PROJECT, PLAN, TI_PROJECT] = ['00000000-0000-7000-8000-00000000f001', '00000000-0000-7000-8000-00000000f002', '00000000-0000-7000-8000-00000000f005'];
      customFields.define(ORIGIN_PRODUCT, [aCustomField({ id: PROJECT, key: 'project' }), aCustomField({ id: PLAN, key: 'plan', type: 'NUMBER' })]);
      customFields.define(TI, [aCustomField({ id: TI_PROJECT, key: 'project' })]);
      const stored = (await tickets.findById(originId)).unwrap().toSnapshot();
      expectOk(
        await tickets.save(
          Ticket.fromSnapshot({
            ...stored,
            tagIds: [RULE],
            customFields: [
              { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Canary obra' },
              { fieldId: PLAN, key: 'plan', type: 'NUMBER', fill: 'MANUAL', value: 3 },
            ],
          }),
        ),
      );
      tickets.outbox.length = 0;
      const made = (await tickets.findById(expectOk(await useCase.execute(command())).ticketId)).unwrap().toSnapshot();
      expect(made.customFields).toEqual([{ fieldId: TI_PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Canary obra' }]);
      expect(made.tagIds).toEqual([]);
    });

    it('records nothing for the copies (no message event, no delivery, no first response), keeps the requester, and leaves the origin ticket untouched', async () => {
      const before = (await tickets.findById(originId)).unwrap().toSnapshot();
      const made = expectOk(await useCase.execute(command({ noteIds: [note.id] })));
      const copies = (await messages.findByTicket(made.ticketId)).filter((m) => m.copiedFrom !== undefined).map((m) => m.id);
      expect(copies).toHaveLength(4);
      const events = [...tickets.outbox, ...messages.outbox, ...dependencies.outbox];
      expect(events.filter((e) => copies.includes(e.aggregateId) || copies.some((id) => JSON.stringify(e.payload).includes(id)))).toEqual([]);
      const ticket = (await tickets.findById(made.ticketId)).unwrap().toSnapshot();
      expect([ticket.contactId, ticket.contact.email, ticket.firstResponseAt]).toEqual([expect.not.stringMatching(JANE), ADA_EMAIL, null]); // the customer never becomes its contact
      // Golden rule 7: neither the customer's address nor any text reaches an event of the new ticket.
      for (const secret of [CUSTOMER_BODY, CUSTOMER_NOTE, CUSTOMER_EMAIL, 'Jane Canary', 'Canary subject of the customer']) expect(JSON.stringify(events)).not.toContain(secret);
      expect(JSON.stringify(ticket)).not.toContain(CUSTOMER_EMAIL);
      expect((await tickets.findById(originId)).unwrap().toSnapshot()).toEqual(before);
      expect(tickets.outbox.every((e) => e.aggregateId !== originId)).toBe(true);
    });
  });

  it("shows the other product the customer's name on a copy they wrote, never their address (ADR-0125 §1, as ADR-0055 §6); the requester's messages keep theirs", async () => {
    const made = expectOk(await useCase.execute(command()));
    const tiAgent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: OUTSIDER, tenantAdmin: false, memberships: [{ productId: TI, role: 'AGENT' }], teamIds: [TI_DESK] };
    const view = expectOk(await new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments).execute({ actor: tiAgent, ticketId: made.ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.messages.map((m) => [m.author.type, m.authorName, m.copiedFrom?.number])).toEqual([
      ['CONTACT', 'Jane Canary', 'IMP-214'],
      ['AGENT', undefined, 'IMP-214'],
      ['CONTACT', 'Jane Canary', 'IMP-214'],
      ['CONTACT', undefined, undefined], // the description: the requester, named by the ticket's contact and the agent who signed it
    ]);
    expect(view.messages[0]?.copiedFrom?.ticketId).toBeNull(); // TI does not read the origin ticket
    expect(JSON.stringify(view)).not.toContain(CUSTOMER_EMAIL);
  });

  it('shows the other product the customer the request is about, beside the agent who opened it (ADR-0147)', async () => {
    const made = expectOk(await useCase.execute(command()));
    const access = new TicketAccessPolicy();
    const reader = new GetTicket(
      tickets, messages, statuses, access, attachments, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      new OriginCustomers(new InMemoryOriginTicketReader(tickets, dependencies), access),
    );
    const agentIn = (productId: string, teamId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: OUTSIDER, tenantAdmin: false, memberships: [{ productId, role: 'AGENT' }], teamIds: [teamId] });
    const view = expectOk(await reader.execute({ actor: agentIn(TI, TI_DESK), ticketId: made.ticketId }));
    const original = (await tickets.findById(originId)).unwrap().toSnapshot();
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.originCustomer).toEqual({ displayName: 'Jane Canary', companyId: original.contact.companyId, contactId: null });
    expect(view.contact.contactId).not.toBe(JANE); // the requester stays the agent who opened it
    expect(JSON.stringify(view)).not.toContain(CUSTOMER_EMAIL);

    const own = expectOk(await reader.execute({ actor: ada, ticketId: originId }));
    expect(own).not.toHaveProperty('originCustomer');
  });

  it('lets an agent who reads the ticket without being of its help desk open one: a SUPERVISOR of the product', async () => {
    requesters.agents.set(OUTSIDER, { email: 'sam@org.example.com' });
    expectOk(await useCase.execute(command({ actor: agent(OUTSIDER, 'SUPERVISOR', []) })));
  });

  it.each([
    ['an agent with no role in the product', agent(OUTSIDER, null, []), new TicketNotFoundError().code],
    ['the customer of the ticket', customer, new OpenTicketNotAllowedError().code],
    ['a VIEWER of the product, who reads the ticket and writes nothing of it (ADR-0121 §3)', agent(OUTSIDER, 'VIEWER', []), new OpenTicketNotAllowedError().code],
  ] as const)('refuses %s, and writes nothing', async (_, actor, code) => {
    requesters.agents.set(OUTSIDER, { email: 'outsider@org.example.com' });
    const refused = await useCase.execute(command({ actor }));
    expect(refused.isErr() && refused.unwrapErr().code).toBe(code);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('answers an origin ticket that does not exist, or is not an id, as not found', async () => {
    expectErr(await useCase.execute(command({ originTicketId: '00000000-0000-7000-8000-0000000000ff' })), TicketNotFoundError);
    expectErr(await useCase.execute(command({ originTicketId: 'IMP-214' })), TicketNotFoundError);
    writesNothing();
  });

  it.each([
    ['CLOSED', (ticket: Ticket) => expectOk(ticket.transitionTo({ statusId: CLOSED_STATUS, statusCategory: StatusCategory.CLOSED }, contexts.create({ actor: ada })))],
    ['DISCARDED', (ticket: Ticket) => expectOk(ticket.discard('SPAM', contexts.create({ actor: ada })))],
  ] as const)('refuses an origin ticket that is %s (TICKET_NOT_MODIFIABLE), and writes nothing', async (reason, move) => {
    const ticket = (await tickets.findById(originId)).unwrap();
    move(ticket);
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe(reason);
    writesNothing();
  });

  it('refuses a frozen origin ticket, and freezes at its end the request of one that will be (ADR-0191 §5)', async () => {
    const before = (await tickets.findById(originId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...before, frozenAt: before.createdAt })));
    tickets.outbox.length = 0;
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe('FROZEN');
    writesNothing();
    const { version } = (await tickets.findById(originId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...before, version, freezesAtEnd: true })));
    const { ticketId } = expectOk(await useCase.execute(command()));
    expect((await tickets.findById(ticketId)).unwrap().freezesAtEnd).toBe(true); // its contact is the agent, who is not frozen
  });

  it.each([
    ['does not receive internal requests', NOT_RECEIVING],
    ['is the origin ticket’s own product', ORIGIN_PRODUCT],
    ['does not exist', '00000000-0000-7000-8000-0000000000fe'],
    ['is not an id', 'TI'],
  ])('refuses a target that %s (INTERNAL_REQUEST_TARGET_NOT_AVAILABLE), and writes nothing', async (_, targetProductId) => {
    targets.receiving.add(ORIGIN_PRODUCT); // its own product is refused even when it receives requests
    expectErr(await useCase.execute(command({ targetProductId })), InternalRequestTargetNotAvailableError);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('refuses a target that receives requests and takes no tickets (inactive, not set up), and writes nothing', async () => {
    intake.withdraw(TI);
    expectErr(await useCase.execute(command()), InternalRequestTargetNotAvailableError);
    writesNothing();
  });

  it.each([
    ['archived or of another product', '00000000-0000-7000-8000-0000000000d9'],
  ])('refuses a topic that is %s (TOPIC_NOT_AVAILABLE), as on intake', async (_, topicId) => {
    topics.allow(ORIGIN_PRODUCT, topicId);
    expectErr(await useCase.execute(command({ topicId })), TopicNotAvailableError);
    expect(expectErr(await useCase.execute(command({ topicId: 'billing' })), InvalidTicketDataError).field).toBe('topicId');
    writesNothing();
  });

  it.each([
    ['an empty subject', { subject: '   ' }, 'INVALID_TICKET_DATA'],
    ['an empty description', { description: '' }, 'INVALID_MESSAGE_DATA'],
  ] as const)('refuses %s before anything is asked or written', async (_, overrides, code) => {
    const refused = await useCase.execute(command(overrides));
    expect(refused.isErr() && refused.unwrapErr().code).toBe(code);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('refuses an opener without an address (no contact to be the requester), and a resolution that keeps losing a race; neither writes', async () => {
    requesters.agents.delete(ADA);
    expect(expectErr(await useCase.execute(command()), InvalidTicketDataError).field).toBe('contact');
    requesters.agents.set(ADA, { email: ADA_EMAIL });
    contacts.failWith(new RequesterConflictError());
    expectErr(await useCase.execute(command()), RequesterConflictError);
    writesNothing();
  });
});
