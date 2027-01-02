import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAliasDirectory, FakeBulletinDirectory, FakeContactDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeTopicDirectory, FakeWidgetOriginDirectory, FakeCustomFieldFormDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { TicketState } from '../../domain/ticket-vocabulary.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentTooLargeError,
  AttachmentUploadNotAllowedError,
  ConversationClosedError,
  InvalidMessageDataError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { OpenTicket } from '../open-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const REOPEN = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const KEY = '00000000-0000-7000-8000-0000000000a9';
const MIB = 1024 * 1024;

const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: KEY, scopes: ['tickets:create'] };

/** ADR-0111 §1-§2: the uploads of a contact join the message that opens their ticket, or their reply, wherever the reply lands. */
describe('customer messages with files (ADR-0111)', () => {
  const clock = new FakeClock(new Date('2026-11-12T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const limits = { ...AttachmentLimits.DEFAULTS };
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let statuses: FakeStatusDirectory;
  let intake: FakeProductIntakeDirectory;
  let numbers: InMemoryTicketNumberSequence;
  let contacts: FakeContactDirectory;
  let open: OpenTicket;
  let write: AddCustomerMessage;
  let sequence = 0;

  beforeEach(() => {
    Object.assign(limits, { maxCustomerBytes: undefined });
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
    statuses.setReopen(PRODUCT, REOPEN);
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    numbers = new InMemoryTicketNumberSequence();
    contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, email: 'jane@acme.example.com', displayName: 'Jane Doe' });
    contacts.add({ contactId: JOHN, email: 'john@acme.example.com', displayName: 'John Roe' });
    const files = { attachments, limits };
    open = new OpenTicket(tickets, messages, numbers, intake, new FakeTopicDirectory(), contacts, new InMemoryUnitOfWork(), contexts, slaKeeper(), new FakeAliasDirectory(), new FakeWidgetOriginDirectory(), new FakeCustomFieldFormDirectory(), new FakeBulletinDirectory(), files);
    const workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, REOPEN);
    write = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, new FakeAppLogger(), { intake, numbers, contacts }, slaKeeper(), files);
  });

  /** A pending upload of the contact, as `UploadCustomerAttachment` leaves it. */
  const uploaded = async (contactId = JANE, overrides: { productId?: string; size?: number; scanStatus?: ScanStatus } = {}): Promise<string> => {
    const attachment = expectOk(
      Attachment.uploadByContact(
        { id: ids.next(), contactId, productId: overrides.productId ?? PRODUCT, filename: 'captura.png', type: 'png', size: overrides.size ?? 1024, sha256: 'a'.repeat(64), scanStatus: overrides.scanStatus ?? ScanStatus.NOT_SCANNED, uploadedAt: clock.now() },
        limits,
      ),
    );
    await attachments.add(attachment);
    return attachment.id;
  };
  const agentUpload = async (ticketId: string): Promise<string> => {
    const attachment = expectOk(
      Attachment.upload({ id: ids.next(), ticketId, agentId: ADA, filename: 'a.pdf', type: 'pdf', size: 10, sha256: 'b'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: clock.now() }, limits),
    );
    await attachments.add(attachment);
    return attachment.id;
  };
  const rowOf = (id: string) => attachments.snapshots().find((row) => row.id === id);
  const states = {
    NEW: { type: 'PRODUCT', statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 },
    CLOSED: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 },
    DISCARDED: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-11-10T12:00:00.000Z'), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } },
  } as const satisfies Record<string, TicketState>;
  const stored = async (state: keyof typeof states): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 700 + sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW_STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer() }),
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, state: states[state] });
    expectOk(await tickets.save(ticket));
    return ticket.id;
  };

  describe('opening a ticket (OpenTicket)', () => {
    it('links the uploads to the first message, on the new ticket, in the same unit of work', async () => {
      const [pdf, png] = [await uploaded(), await uploaded()];
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: 'See the screenshots', attachmentIds: [pdf, png] }));
      const first = messages.stored().find((message) => message.ticketId === ticketId);
      expect(first?.attachmentIds).toEqual([pdf, png]);
      for (const id of [pdf, png]) expect(rowOf(id)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId: first?.id });
    });

    it('still needs text: files alone do not open a ticket (ADR-0039)', async () => {
      const file = await uploaded();
      expectErr(await open.execute({ actor: customer(), body: ' ', attachmentIds: [file] }), InvalidMessageDataError);
      expect(rowOf(file)?.state).toBe(AttachmentState.PENDING);
    });

    it('refuses files from a service with an API key (403: a later ADR decides whose upload it would be)', async () => {
      const file = await uploaded();
      expectErr(await open.execute({ actor: service, body: 'x', requester: { email: 'jane@acme.example.com' }, attachmentIds: [file] }), AttachmentUploadNotAllowedError);
      expect(tickets.snapshots()).toEqual([]);
    });

    it.each<[string, () => Promise<string>, new (...args: never[]) => unknown]>([
      ['an upload of another contact', () => uploaded(JOHN), AttachmentNotAvailableError],
      ['an upload for another product', () => uploaded(JANE, { productId: OTHER_PRODUCT }), AttachmentNotAvailableError],
      ['an id that names no file', () => Promise.resolve('00000000-0000-7000-8000-00000000beef'), AttachmentNotFoundError],
      ['a value that is not an id', () => Promise.resolve('captura.png'), AttachmentNotFoundError],
    ])('refuses %s, linking nothing (the unit of work rolls the ticket back: the e2e tests pin it)', async (_, file, error) => {
      const id = await file();
      expectErr(await open.execute({ actor: customer(), body: 'x', attachmentIds: [id] }), error as never);
      expect(attachments.snapshots().filter((row) => row.state === AttachmentState.LINKED)).toEqual([]);
    });

    // Refusing either would leave the customer with a message that does not go out for a reason nobody tells them.
    it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('links an upload the scanner holds back as %s, in a new ticket and in a reply, still held (ADR-0194 §2)', async (scanStatus) => {
      const [first, second] = [await uploaded(JANE, { scanStatus }), await uploaded(JANE, { scanStatus })];
      const { ticketId } = expectOk(await open.execute({ actor: customer(), body: 'x', attachmentIds: [first] }));
      expectOk(await write.execute({ actor: customer(), ticketId, body: '', attachmentIds: [second] }));
      for (const id of [first, second]) expect(rowOf(id)).toMatchObject({ state: AttachmentState.LINKED, ticketId, scanStatus });
    });

    it('refuses an agent upload of a ticket of the contact (a contact never links an agent upload)', async () => {
      const ticketId = await stored('NEW');
      const file = await agentUpload(ticketId);
      expectErr(await write.execute({ actor: customer(), ticketId, body: 'x', attachmentIds: [file] }), AttachmentNotAvailableError);
    });

    it('keeps the inbound limits of an e-mail: 10 files and 25 MB together', async () => {
      const eleven = await Promise.all(Array.from({ length: 11 }, () => uploaded()));
      expectErr(await open.execute({ actor: customer(), body: 'x', attachmentIds: eleven }), TooManyAttachmentsError);
      const heavy = await Promise.all(Array.from({ length: 3 }, () => uploaded(JANE, { size: 9 * MIB })));
      expectErr(await open.execute({ actor: customer(), body: 'x', attachmentIds: heavy }), AttachmentTooLargeError);
      expectOk(await open.execute({ actor: customer(), body: 'x', attachmentIds: heavy.slice(0, 2) }));
    });

    it('carries together what the installation lets a customer send (ADR-0162 §1), whether it opens a ticket or replies', async () => {
      Object.assign(limits, { maxCustomerBytes: 35 * MIB });
      const files = (): Promise<string[]> => Promise.all([20 * MIB, 15 * MIB].map((size) => uploaded(JANE, { size })));
      const opened = expectOk(await open.execute({ actor: customer(), body: 'x', attachmentIds: await files() }));
      expectOk(await write.execute({ actor: customer(), ticketId: opened.ticketId, body: 'x', attachmentIds: await files() }));
      expectErr(await open.execute({ actor: customer(), body: 'x', attachmentIds: [...(await files()), await uploaded()] }), AttachmentTooLargeError);
    });
  });

  describe('a reply (AddCustomerMessage)', () => {
    it('may carry files only, linked to the message on the ticket written on (ADR-0049 §7)', async () => {
      const ticketId = await stored('NEW');
      const file = await uploaded();
      const { messageId } = expectOk(await write.execute({ actor: customer(), ticketId, body: '', attachmentIds: [file] }));
      expect(messages.stored().find((message) => message.id === messageId)).toMatchObject({ body: '', visibility: 'PUBLIC', attachmentIds: [file] });
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId });
    });

    it('takes its files to the follow-up when the ticket is CLOSED (ADR-0035 §2), files only too', async () => {
      const closed = await stored('CLOSED');
      const file = await uploaded();
      const { ticketId, messageId } = expectOk(await write.execute({ actor: customer(), ticketId: closed, body: '', attachmentIds: [file] }));
      expect(ticketId).not.toBe(closed);
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId });
      expect(messages.stored().find((message) => message.id === messageId)?.attachmentIds).toEqual([file]);
    });

    it('links nothing when the conversation is closed (409): the cleanup takes the files later', async () => {
      const discarded = await stored('DISCARDED');
      const file = await uploaded();
      expectErr(await write.execute({ actor: customer(), ticketId: discarded, body: 'x', attachmentIds: [file] }), ConversationClosedError);
      expect(rowOf(file)?.state).toBe(AttachmentState.PENDING);
    });

    it('refuses an upload of another contact and rolls the message back', async () => {
      const ticketId = await stored('NEW');
      const johns = await uploaded(JOHN);
      expectErr(await write.execute({ actor: customer(), ticketId, body: 'x', attachmentIds: [johns] }), AttachmentNotAvailableError);
      expect(rowOf(johns)?.state).toBe(AttachmentState.PENDING);
    });

    it('links a file once: a second message is refused', async () => {
      const ticketId = await stored('NEW');
      const file = await uploaded();
      expectOk(await write.execute({ actor: customer(), ticketId, body: 'one', attachmentIds: [file] }));
      expectErr(await write.execute({ actor: customer(), ticketId, body: 'two', attachmentIds: [file] }), AttachmentNotAvailableError);
    });

    it('still refuses a reply with neither text nor files', async () => {
      const ticketId = await stored('NEW');
      expectErr(await write.execute({ actor: customer(), ticketId, body: '  ', attachmentIds: [] }), InvalidMessageDataError);
    });
  });

  // ADR-0116 §9: a customer of a group's widget uploads for the group (it names no product); the upload joins the message they write through that group, on
  // the ticket of the alias's product or on their ticket of a member product, and never a message through a product's widget.
  describe('through a group\'s widget', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const ALIAS = '00000000-0000-7000-8000-0000000000f3';
    const TOPIC = '00000000-0000-7000-8000-0000000000f4';
    const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, groupId: GROUP, companyScope: false };
    let groups: InMemoryGroupMembershipDirectory;
    let viaGroup: AddCustomerMessage;
    const groupUpload = async (): Promise<string> => {
      const attachment = expectOk(
        Attachment.uploadByContact({ id: ids.next(), contactId: JANE, groupId: GROUP, filename: 'captura.png', type: 'png', size: 1024, sha256: 'a'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: clock.now() }, limits),
      );
      await attachments.add(attachment);
      return attachment.id;
    };

    beforeEach(() => {
      groups = new InMemoryGroupMembershipDirectory();
      groups.add(GROUP, PRODUCT);
      const aliases = new FakeAliasDirectory();
      aliases.set(GROUP, ALIAS, { productId: PRODUCT, topicId: TOPIC, label: 'Algo no funciona' });
      const files = { attachments, limits };
      open = new OpenTicket(tickets, messages, numbers, intake, new FakeTopicDirectory(), contacts, new InMemoryUnitOfWork(), contexts, slaKeeper(), aliases, new FakeWidgetOriginDirectory(), new FakeCustomFieldFormDirectory(), new FakeBulletinDirectory(), files);
      const workflows = new FakeWorkflowDirectory();
      workflows.reference(PRODUCT, 1, REOPEN);
      viaGroup = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, new FakeAppLogger(), { intake, numbers, contacts }, slaKeeper(), files, groups);
    });

    it('links the group\'s uploads to the first message of a ticket opened through an alias', async () => {
      const file = await groupUpload();
      const { ticketId } = expectOk(await open.execute({ actor: ofGroup, body: 'See the screenshot', aliasId: ALIAS, attachmentIds: [file] }));
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, ticketId });
    });

    it('links the group\'s uploads to a reply on their ticket of a member product', async () => {
      const ticketId = await stored('NEW');
      const file = await groupUpload();
      const { messageId } = expectOk(await viaGroup.execute({ actor: ofGroup, ticketId, body: 'One more', attachmentIds: [file] }));
      expect(rowOf(file)).toMatchObject({ state: AttachmentState.LINKED, ticketId, messageId });
    });

    it('refuses an upload of the product\'s widget on a message through the group, and the group\'s on a message through the product\'s widget', async () => {
      const ticketId = await stored('NEW');
      const [ofProduct, ofTheGroup] = [await uploaded(), await groupUpload()];
      expectErr(await viaGroup.execute({ actor: ofGroup, ticketId, body: 'Mine', attachmentIds: [ofProduct] }), AttachmentNotAvailableError);
      expectErr(await write.execute({ actor: customer(), ticketId, body: 'Mine', attachmentIds: [ofTheGroup] }), AttachmentNotAvailableError);
      expect([rowOf(ofProduct)?.state, rowOf(ofTheGroup)?.state]).toEqual([AttachmentState.PENDING, AttachmentState.PENDING]);
    });
  });
});
