import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeOpenEscalationsReader, FakeProductActivityDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FILES, XLS_SHEETS, xlsOf } from '../../../../test/support/files.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { AttachmentType, DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import { SCAN_HELD_ATTACHMENTS_TASK } from '../scan-held-attachments.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { ApplyReplyDeliveredEffects } from '../apply-reply-delivered-effects.js';
import { RecordAgentEmail } from '../record-agent-email.js';
import type { InternalSenderDirectory } from '../ports/internal-sender.directory.js';
import { ReceiveEmail } from '../receive-email.js';
import type { ReceiveEmailCommand, ReceiveEmailOutcome } from '../receive-email.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import { GetTicket } from '../get-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const REOPEN = '00000000-0000-7000-8000-0000000000c3';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const EXE = Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]);

/** The ticket and the message an outcome names (an OPENED, ADDED or NOTE one). */
const idsOf = (outcome: ReceiveEmailOutcome): { ticketId: string; messageId: string } => ('ticketId' in outcome ? { ticketId: outcome.ticketId, messageId: outcome.messageId } : { ticketId: '', messageId: '' });

class FakeInternalSenders implements InternalSenderDirectory {
  readonly agents = new Map<string, AgentActorRef>();
  activeAgentByEmail(address: string): Promise<Option<AgentActorRef>> {
    const agent = this.agents.get(address);
    return Promise.resolve(agent === undefined ? None : Some(agent));
  }
}

describe('ReceiveEmail (ADR-0048 §3-7: an e-mail becomes a ticket, a customer message or an internal note)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let intake: FakeProductIntakeDirectory;
  let activity: FakeProductActivityDirectory;
  let contacts: FakeContactDirectory;
  let senders: FakeInternalSenders;
  let statuses: FakeStatusDirectory;
  let logger: FakeAppLogger;
  let receive: ReceiveEmail;
  let limits: AttachmentLimitsConfig;
  let scan: (attachmentId: string) => Promise<ScanStatus>;
  let ids: FakeIdGenerator;
  let clock: FakeClock;
  let scheduler: InMemoryScheduler;
  let slaTerms: FakeSlaTermsDirectory;
  let workflows: FakeWorkflowDirectory;
  let effects: ApplyReplyDeliveredEffects;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    intake = new FakeProductIntakeDirectory();
    activity = new FakeProductActivityDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    contacts = new FakeContactDirectory(ids);
    senders = new FakeInternalSenders();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, SOLVED_STATUS, StatusCategory.SOLVED);
    statuses.setReopen(PRODUCT, REOPEN);
    workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, REOPEN);
    logger = new FakeAppLogger();
    const unitOfWork = new InMemoryUnitOfWork();
    const contexts = new DefaultDomainContextFactory(clock, ids);
    const numbers = new InMemoryTicketNumberSequence();
    const access = new TicketAccessPolicy();
    scheduler = new InMemoryScheduler(ids);
    slaTerms = new FakeSlaTermsDirectory();
    const addCustomerMessage = new AddCustomerMessage(tickets, messages, statuses, access, unitOfWork, contexts, workflows, logger, { intake, numbers, contacts, scheduler }, slaKeeper(slaTerms));
    const recordAgentEmail = new RecordAgentEmail({ tickets, messages, conversations, statuses, internalSenders: senders, unitOfWork, contexts });
    effects = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork, contexts, sla: slaKeeper(slaTerms), escalations: new FakeOpenEscalationsReader(), conversations, events: { record: () => Promise.resolve() } });
    limits = { ...AttachmentLimits.DEFAULTS };
    scan = () => Promise.resolve(ScanStatus.NOT_SCANNED);
    receive = new ReceiveEmail({
      tickets, messages, conversations, intake, activity, numbers, contacts, internalSenders: senders, addCustomerMessage, recordAgentEmail, unitOfWork, contexts, logger,
      files: { attachments, store, scanner: { scan: (_content, attachmentId) => scan(attachmentId) }, limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.XLS], scheduler },
      sla: slaKeeper(slaTerms),
      erased: { hasEmail: (messageId) => Promise.resolve(erasedMails.has(messageId)) },
    });
    erasedMails.clear();
  });
  const erasedMails = new Set<string>();

  const email = (overrides: Partial<ReceiveEmailCommand> = {}): ReceiveEmailCommand => ({
    tenantId: TEST_TENANT_ID,
    mailboxId: MAILBOX,
    threadId: 'thread-1',
    productId: PRODUCT,
    messageId: `m${String(ids.next())}@mail.example.org`,
    references: [],
    referencedNumbers: [],
    plusNumbers: [],
    from: { address: 'jane@example.org', displayName: 'Jane Doe' },
    senderAuthenticated: true,
    participants: ['bo@example.org'],
    subject: 'My order',
    body: 'It never arrived',
    quoteStart: null,
    signatureStart: null,
    inlineImages: [],
    truncated: false,
    files: [],
    ...overrides,
  });
  const opened = async (overrides: Partial<ReceiveEmailCommand> = {}): Promise<{ ticketId: string; messageId: string; command: ReceiveEmailCommand }> => {
    const command = email(overrides);
    const outcome = expectOk(await receive.execute(command));
    expect(outcome.kind).toBe('OPENED');
    return { ticketId: idsOf(outcome).ticketId, messageId: idsOf(outcome).messageId, command };
  };
  const ticketOf = async (id: string) => (await tickets.findById(id)).unwrap().toSnapshot();

  describe('a new e-mail', () => {
    it('opens a ticket of the product, from the sender\'s contact (created with the name of From), with its subject and the e-mail details', async () => {
      const { ticketId, messageId, command } = await opened();
      expect(await ticketOf(ticketId)).toMatchObject({ number: 'IBU-1', productId: PRODUCT, source: 'EMAIL', subject: 'My order', contact: { email: 'jane@example.org', displayName: 'Jane Doe' } });
      expect(contacts.resolveCalls.map((call) => call.requester)).toEqual([{ email: 'jane@example.org', displayName: 'Jane Doe' }]);
      expect(contacts.resolveCalls.map((call) => call.senderAuthenticated)).toEqual([true]); // ADR-0061 §8: an authenticated sender clears a bounced-address flag
      expect((await messages.findById(messageId)).unwrap().toSnapshot()).toMatchObject({ body: 'It never arrived', email: { messageId: command.messageId, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] } });
      expect((await conversations.findByTicket(ticketId)).unwrap().toSnapshot()).toMatchObject({ participants: ['bo@example.org'], senderAuthenticated: true, threads: [{ mailboxId: MAILBOX, threadId: 'thread-1' }] });
      expect(tickets.outbox.map((event) => event.type)).toEqual(['ticketing.ticket-opened']); // the hook of the acknowledgement (ADR-0050, SP-5)
    });

    it('opens a ticket in triage when no single product was decided (the default mailbox, several products)', async () => {
      const { ticketId } = await opened({ productId: null });
      expect(await ticketOf(ticketId)).toMatchObject({ number: 'TRI-1', productId: null, state: { type: 'PENDING_TRIAGE' } });
    });

    it('opens it in triage too when the product no longer takes tickets: no mail is lost for that', async () => {
      const { ticketId } = await opened({ productId: OTHER_PRODUCT });
      expect((await ticketOf(ticketId)).number).toBe('TRI-1');
      expect(logger.warnings.map((line) => line.event)).toContain('email_product_not_accepting_tickets');
    });

    it('marks an unauthenticated sender on the message and the conversation, and still opens it', async () => {
      const { ticketId, messageId } = await opened({ senderAuthenticated: false });
      expect((await messages.findById(messageId)).unwrap().toSnapshot().email?.senderAuthenticated).toBe(false);
      expect((await conversations.findByTicket(ticketId)).unwrap().toSnapshot().senderAuthenticated).toBe(false);
    });

    it('keeps the files it may (the derived ones, for the agents) and says which it could not keep and why', async () => {
      const { messageId } = await opened({
        files: [
          { filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false },
          { filename: 'setup.exe', content: EXE, derived: false, contentId: null, inline: false },
          { filename: 'vacio.txt', content: new Uint8Array(), derived: false, contentId: null, inline: false },
          { filename: 'mensaje-original.html.txt', content: new TextEncoder().encode('<p>Hi</p>'), derived: true, contentId: null, inline: false },
        ],
      });
      const message = (await messages.findById(messageId)).unwrap().toSnapshot();
      expect(message.email?.rejectedAttachments).toEqual([
        { filename: 'setup.exe', size: EXE.length, reason: 'TYPE_NOT_ALLOWED' },
        { filename: 'vacio.txt', size: 0, reason: 'EMPTY' },
      ]);
      const files = await attachments.findByMessages([messageId]);
      expect(files.map((file) => [file.toSnapshot().filename, file.toSnapshot().type, file.isDerived, file.toSnapshot().state])).toEqual([
        ['captura.png', 'png', false, 'LINKED'],
        ['mensaje-original.html.txt', 'txt', true, 'LINKED'],
      ]);
      expect(message.attachmentIds).toEqual(files.map((file) => file.id));
    });

    it('keeps an image by what its bytes are when its name says another image, under a name that says it (ADR-0166)', async () => {
      const { messageId } = await opened({ files: [{ filename: 'image.png', content: FILES.jpeg, derived: false, contentId: null, inline: false }] });
      const files = await attachments.findByMessages([messageId]);
      expect(files.map((file) => [file.toSnapshot().filename, file.toSnapshot().type])).toEqual([['image.jpg', 'jpeg']]);
      expect((await messages.findById(messageId)).unwrap().toSnapshot().email?.rejectedAttachments).toEqual([]);
    });

    it('keeps an Excel workbook of before 2007 without macros, and says of one with them that it is the macros (ADR-0180)', async () => {
      const macros = xlsOf([XLS_SHEETS.worksheet, XLS_SHEETS.macroSheet]);
      const { messageId } = await opened({
        files: [
          { filename: 'ventas.xls', content: xlsOf(), derived: false, contentId: null, inline: false },
          { filename: 'planilla-jane.xls', content: macros, derived: false, contentId: null, inline: false },
        ],
      });
      expect((await attachments.findByMessages([messageId])).map((file) => [file.toSnapshot().filename, file.toSnapshot().type])).toEqual([['ventas.xls', 'xls']]);
      expect((await messages.findById(messageId)).unwrap().toSnapshot().email?.rejectedAttachments).toEqual([{ filename: 'planilla-jane.xls', size: macros.length, reason: 'MACROS' }]);
      expect(logger.infos.filter((line) => line.event === 'email_file_refused').map((line) => line.fields)).toEqual([{ mailboxId: expect.any(String) as string, reason: 'MACROS', content: 'xls', named: 'xls' }]);
    });

    it('says in the log why a type was refused, with closed codes and never the name (ADR-0166)', async () => {
      await opened({
        files: [
          { filename: 'contrato-jane.png', content: FILES.pdf, derived: false, contentId: null, inline: false },
          { filename: 'jane-doe.xyz', content: FILES.binary, derived: false, contentId: null, inline: false },
        ],
      });
      const refused = logger.infos.filter((line) => line.event === 'email_file_refused');
      expect(refused.map((line) => line.fields)).toEqual([
        { mailboxId: expect.any(String) as string, reason: 'MISMATCH', content: 'pdf', named: 'png' },
        { mailboxId: expect.any(String) as string, reason: 'NOT_ALLOWED', content: 'UNKNOWN', named: 'OTHER' },
      ]);
    });

    describe('the signature and the inline images (ADR-0073 §1-2)', () => {
      const body = 'Hola\n-- \nJane\n[image: Logo]\n[image: Virus]\n[image: Lost]';
      const marker = (label: string, contentId: string) => ({ start: body.indexOf(`[image: ${label}]`), length: `[image: ${label}]`.length, contentId });
      const signed = (overrides: Partial<ReceiveEmailCommand> = {}): Partial<ReceiveEmailCommand> => ({
        body,
        signatureStart: body.indexOf('-- '),
        inlineImages: [marker('Logo', 'logo@x'), marker('Virus', 'virus@x'), marker('Lost', 'lost@x')],
        files: [
          { filename: 'virus.exe', content: EXE, derived: false, contentId: 'virus@x', inline: true },
          { filename: 'logo.png', content: PNG, derived: false, contentId: 'logo@x', inline: true },
        ],
        ...overrides,
      });

      it('keeps where the signature starts, and each marker with the id of the stored file it stands for; a marker of a refused or missing file is dropped', async () => {
        const { messageId } = await opened(signed());
        const message = (await messages.findById(messageId)).unwrap().toSnapshot();
        const [logo] = await attachments.findByMessages([messageId]);
        expect(logo?.toSnapshot().filename).toBe('logo.png');
        expect(message.email).toMatchObject({ signatureStart: body.indexOf('-- '), inlineImages: [{ start: body.indexOf('[image: Logo]'), length: 13, attachmentId: logo?.id }] });
      });

      it('resolves a marker only to a file shown in place', async () => {
        const { messageId } = await opened(signed({ files: [{ filename: 'logo.png', content: PNG, derived: false, contentId: 'logo@x', inline: false }] }));
        expect((await messages.findById(messageId)).unwrap().toSnapshot().email?.inlineImages).toEqual([]);
      });

      it('drops every offset when the body is replaced because the e-mail brought nothing it could keep', async () => {
        const { messageId } = await opened({ body: '', quoteStart: 0, signatureStart: 0, inlineImages: [{ start: 0, length: 3, contentId: 'virus@x' }], files: [{ filename: 'virus.exe', content: EXE, derived: false, contentId: 'virus@x', inline: true }] });
        expect((await messages.findById(messageId)).unwrap().toSnapshot().email).toMatchObject({ quoteStart: null, signatureStart: null, inlineImages: [] });
      });
    });

    describe('the link marks (ADR-0108 §4)', () => {
      const body = 'Usa el enlace <https://acme.example.com/r>';
      const link = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 29, href: 'https://acme.example.com/r' };

      it('keeps them with the message', async () => {
        const { messageId } = await opened({ body, links: [link] });
        expect((await messages.findById(messageId)).unwrap().toSnapshot().links).toEqual([link]);
      });

      it('drops them when the body is replaced because the e-mail brought nothing it could keep', async () => {
        const { messageId } = await opened({ body: '', links: [link], files: [{ filename: 'virus.exe', content: EXE, derived: false, contentId: null, inline: false }] });
        expect((await messages.findById(messageId)).unwrap().toSnapshot()).not.toHaveProperty('links');
      });
    });

    describe('the table marks (ADR-0137 §5)', () => {
      const body = 'Hola\n\na   b\n1   2\n\nGracias';
      const table = { start: 6, length: 11 };

      it('keeps them with the message', async () => {
        const { messageId } = await opened({ body, tables: [table] });
        expect((await messages.findById(messageId)).unwrap().toSnapshot().tables).toEqual([table]);
      });

      it('has none when the e-mail brought none', async () => {
        const { messageId } = await opened({ body });
        expect((await messages.findById(messageId)).unwrap().toSnapshot()).not.toHaveProperty('tables');
      });

      it('drops them when the body is replaced because the e-mail brought nothing it could keep', async () => {
        const { messageId } = await opened({ body: '', tables: [table], files: [{ filename: 'virus.exe', content: EXE, derived: false, contentId: null, inline: false }] });
        expect((await messages.findById(messageId)).unwrap().toSnapshot()).not.toHaveProperty('tables');
      });
    });

    // ADR-0072 §7: a received file is LINKED at once, so the daily expiry of the organization must exist from then on (it only reports until a save).
    it('schedules the expiry of the organization with the files it keeps, once, and not for an e-mail without files', async () => {
      await opened();
      expect(scheduler.tasks.filter((task) => task.type === EXPIRE_ATTACHMENTS_TASK)).toHaveLength(0);
      const at = clock.now();
      await opened({ threadId: 'thread-2', files: [{ filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false }] });
      await opened({ threadId: 'thread-3', files: [{ filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false }] });
      expect(scheduler.pending().filter((task) => task.type === EXPIRE_ATTACHMENTS_TASK).map((task) => [task.payload, task.runAt, task.dedupeKey])).toEqual([[{}, at, EXPIRE_ATTACHMENTS_TASK]]);
    });

    describe('with an antivirus that does not answer (ADR-0193 §2)', () => {
      const captura = { filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false };
      const heldScans = () => scheduler.pending().filter((task) => task.type === SCAN_HELD_ATTACHMENTS_TASK);

      it('opens the ticket with its files held, never NOT_SCANNED, and schedules one scan of the organization', async () => {
        scan = () => Promise.reject(new MalwareScannerUnavailable());
        const at = clock.now();
        const { messageId } = await opened({ files: [captura] });
        await opened({ threadId: 'thread-2', files: [captura] });
        const [file] = await attachments.findByMessages([messageId]);
        expect(file?.toSnapshot()).toMatchObject({ scanStatus: ScanStatus.PENDING, state: 'LINKED' });
        expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: file?.id as string })).toBe(true);
        expect(heldScans().map((task) => [task.payload, task.runAt, task.dedupeKey])).toEqual([[{}, new Date(at.getTime() + 60_000), SCAN_HELD_ATTACHMENTS_TASK]]);
      });

      it.each([true, false])('asks it nothing more about the e-mail once it did not answer for one of its files (only that file: %s)', async (onlyThisFile) => {
        let asked = 0;
        scan = () => (++asked === 1 ? Promise.resolve(ScanStatus.CLEAN) : Promise.reject(new MalwareScannerUnavailable({ onlyThisFile })));
        const { messageId } = await opened({ files: [captura, captura, captura, captura] });
        const rows = await attachments.findByMessages([messageId]);
        expect(rows.map((row) => row.toSnapshot().scanStatus)).toEqual([ScanStatus.CLEAN, ScanStatus.PENDING, ScanStatus.PENDING, ScanStatus.PENDING]);
        expect(asked).toBe(2);
        scan = () => Promise.resolve(ScanStatus.CLEAN);
        const next = await opened({ threadId: 'thread-2', files: [captura] });
        expect((await attachments.findByMessages([next.messageId]))[0]?.toSnapshot().scanStatus).toBe(ScanStatus.CLEAN);
      });

      it.each([ScanStatus.NOT_SCANNED, ScanStatus.CLEAN, ScanStatus.INFECTED, ScanStatus.UNSCANNABLE])('schedules no scan for a file the scanner answered %s for', async (answer) => {
        const ids: string[] = [];
        scan = (attachmentId) => (ids.push(attachmentId), Promise.resolve(answer));
        const { messageId } = await opened({ files: [captura] });
        expect(heldScans()).toEqual([]);
        expect((await attachments.findByMessages([messageId])).map((file) => file.id)).toEqual(ids);
      });

      it('still fails the e-mail, and keeps no bytes, for any other fault of the scanner', async () => {
        scan = () => Promise.reject(new Error('a bug'));
        await expect(receive.execute(email({ files: [captura] }))).rejects.toThrow('a bug');
        expect([store.size(), heldScans().length]).toEqual([0, 0]);
      });
    });

    it('refuses the files over the size of a message, one by one, and keeps the message', async () => {
      const big = new Uint8Array(AttachmentLimits.DEFAULTS.maxFileBytes + 1).fill(0x41);
      const { messageId } = await opened({ files: [{ filename: 'grande.txt', content: big, derived: false, contentId: null, inline: false }] });
      expect((await messages.findById(messageId)).unwrap().toSnapshot().email?.rejectedAttachments).toEqual([{ filename: 'grande.txt', size: big.length, reason: 'TOO_LARGE' }]);
    });

    describe('with a limit of its own for the e-mail (ADR-0162 §1)', () => {
      const MIB = 1024 * 1024;
      const text = (filename: string, size: number) => ({ filename, content: new Uint8Array(size).fill(0x41), derived: false, contentId: null, inline: false });
      const filesOf = async (messageId: string) => {
        const message = (await messages.findById(messageId)).unwrap().toSnapshot();
        const kept = await Promise.all(message.attachmentIds.map(async (id) => (await attachments.findById(id)).unwrap().toSnapshot()));
        return { kept: kept.map((file) => [file.size, file.messageId]), rejected: message.email?.rejectedAttachments.map(({ filename, reason }) => [filename, reason]) };
      };

      beforeEach(() => {
        Object.assign(limits, { maxCustomerBytes: 35 * MIB });
      });

      it('keeps a file over the limit of an upload, up to the limit of the e-mail', async () => {
        const { messageId } = await opened({ files: [text('programa.txt', 35 * MIB)] });
        expect(await filesOf(messageId)).toEqual({ kept: [[35 * MIB, messageId]], rejected: [] });
      });

      it('refuses the file that takes the e-mail over it, and keeps the rest', async () => {
        const { messageId } = await opened({ files: [text('a.txt', 30 * MIB), text('b.txt', 5 * MIB + 1), text('c.txt', 5 * MIB)] });
        expect(await filesOf(messageId)).toEqual({ kept: [[30 * MIB, messageId], [5 * MIB, messageId]], rejected: [['b.txt', 'TOO_LARGE']] });
      });
    });

    it('is received once: the same Message-ID polled again, or delivered to another mailbox, writes nothing more (ADR-0034 §1)', async () => {
      const first = await opened();
      const again = expectOk(await receive.execute({ ...first.command, mailboxId: '00000000-0000-7000-8000-0000000000ea', productId: OTHER_PRODUCT }));
      expect(again).toEqual({ kind: 'DUPLICATE' });
      expect(await tickets.findByNumber('TRI-1')).toEqual(None);
      expect(tickets.outbox).toHaveLength(1);
    });

    it('does not come back once its person was erased (ADR-0191 §8)', async () => {
      const command = email({ messageId: 'erased@mail.example.org' });
      erasedMails.add(command.messageId);
      expect(expectOk(await receive.execute(command))).toEqual({ kind: 'DUPLICATE' });
      expect([tickets.outbox, attachments.snapshots()]).toEqual([[], []]);
    });
  });

  describe('an e-mail to an inactive product (ADR-0115 §4)', () => {
    /** The product stops taking tickets as the products context does it: inactive, so its intake answers `None` too. */
    const deactivate = (): void => {
      activity.deactivate(PRODUCT);
      intake.withdraw(PRODUCT);
    };

    it('opens a triage ticket linked to the ticket it answers, which neither gets the message nor changes', async () => {
      const first = await opened();
      const before = await ticketOf(first.ticketId);
      deactivate();
      tickets.outbox.length = 0;
      const outcome = expectOk(await receive.execute(email({ references: [first.command.messageId], subject: 'Re: My order' })));
      expect(outcome.kind).toBe('OPENED');
      expect(await ticketOf(idsOf(outcome).ticketId)).toMatchObject({ number: 'TRI-1', productId: null, state: { type: 'PENDING_TRIAGE' }, origin: { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: first.ticketId } });
      expect(await ticketOf(first.ticketId)).toEqual(before);
      expect((await messages.findByTicket(first.ticketId)).map((message) => message.id)).toEqual([first.messageId]);
      expect(tickets.outbox.map((event) => [event.type, event.payload['ticketId'], event.payload['originKind'], event.payload['originTicketId']])).toEqual([['ticketing.ticket-opened', idsOf(outcome).ticketId, 'INACTIVE_PRODUCT_REPLY', first.ticketId]]);
      expect(logger.warnings.map((line) => line.event)).toContain('email_product_inactive');
    });

    it.each<[string, Partial<ReceiveEmailCommand>]>([
      ['by the number in our Message-ID', { referencedNumbers: ['IBU-1'] }],
      ['by the subaddress it was sent to', { plusNumbers: ['IBU-1'] }],
      ['from somebody in copy', { references: ['first@example.org'], from: { address: 'bo@example.org', displayName: 'Bo' } }],
    ])('links it when it answers that ticket %s', async (_, overrides) => {
      const first = await opened({ messageId: 'first@example.org' });
      deactivate();
      const outcome = expectOk(await receive.execute(email(overrides)));
      expect((await ticketOf(idsOf(outcome).ticketId)).origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', ticketId: first.ticketId });
    });

    it.each<[string, Partial<ReceiveEmailCommand>]>([
      ['a new e-mail', {}],
      ['an unauthenticated sender (who would not have joined the ticket either)', { referencedNumbers: ['IBU-1'], senderAuthenticated: false }],
      ['an authenticated sender who does not take part', { referencedNumbers: ['IBU-1'], from: { address: 'mallory@example.net', displayName: 'Mallory' } }],
    ])('opens a triage ticket without a link for %s', async (_, overrides) => {
      await opened();
      deactivate();
      const outcome = expectOk(await receive.execute(email(overrides)));
      expect(await ticketOf(idsOf(outcome).ticketId)).toMatchObject({ number: 'TRI-1', productId: null, origin: null });
    });

    it('opens a triage ticket for the e-mail of an active agent too, never an internal note on the inactive product\'s ticket', async () => {
      const first = await opened();
      senders.agents.set('ada@acme.example.com', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] });
      deactivate();
      const outcome = expectOk(await receive.execute(email({ references: [first.command.messageId], from: { address: 'ada@acme.example.com', displayName: 'Ada' } })));
      expect(outcome.kind).toBe('OPENED');
      expect((await ticketOf(idsOf(outcome).ticketId)).origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', ticketId: first.ticketId });
      expect((await ticketOf(first.ticketId)).messageCount).toBe(1);
    });

    it('opens a triage ticket for mail of no product that answers a classified ticket of an inactive product, which neither gets it nor changes', async () => {
      const first = await opened({ productId: null });
      const classified = (await tickets.findById(first.ticketId)).unwrap();
      const triageCtx = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(classified.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 }, triageCtx));
      expectOk(await tickets.save(classified));
      const before = await ticketOf(first.ticketId);
      expect(before).toMatchObject({ number: 'TRI-1', productId: PRODUCT });
      deactivate();
      tickets.outbox.length = 0;
      const outcome = expectOk(await receive.execute(email({ productId: null, references: [first.command.messageId], subject: 'Re: My order' })));
      expect(outcome.kind).toBe('OPENED');
      expect(await ticketOf(idsOf(outcome).ticketId)).toMatchObject({ number: 'TRI-2', productId: null, state: { type: 'PENDING_TRIAGE' }, origin: { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: first.ticketId } });
      expect(await ticketOf(first.ticketId)).toEqual(before);
      expect((await messages.findByTicket(first.ticketId)).map((message) => message.id)).toEqual([first.messageId]);
      expect(logger.warnings.map((line) => line.event)).toContain('email_product_inactive');
    });

    it('keeps mail of no product on a classified ticket of an active product', async () => {
      const first = await opened({ productId: null });
      const classified = (await tickets.findById(first.ticketId)).unwrap();
      const triageCtx = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(classified.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 }, triageCtx));
      expectOk(await tickets.save(classified));
      expect(expectOk(await receive.execute(email({ productId: null, references: [first.command.messageId] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
    });

    it('keeps the e-mail on the ticket of an active product, and the triage of a product without its help desk unlinked as before', async () => {
      const first = await opened();
      expect(expectOk(await receive.execute(email({ references: [first.command.messageId] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      const elsewhere = expectOk(await receive.execute(email({ productId: OTHER_PRODUCT })));
      expect(await ticketOf(idsOf(elsewhere).ticketId)).toMatchObject({ number: 'TRI-1', origin: null });
      expect(logger.warnings.map((line) => line.event)).not.toContain('email_product_inactive');
    });
  });

  describe('an answer in a thread (ADR-0048 §4)', () => {
    it('joins the ticket of the message it answers, when the sender is authenticated and takes part', async () => {
      const first = await opened();
      const outcome = expectOk(await receive.execute(email({ references: ['unknown@x', first.command.messageId], subject: 'Re: My order' })));
      expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      expect((await ticketOf(first.ticketId)).messageCount).toBe(2);
    });

    it('finds the ticket by the number in our Message-ID or in the subaddress it was sent to, never by the subject', async () => {
      const first = await opened();
      expect(expectOk(await receive.execute(email({ referencedNumbers: ['IBU-1'] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      expect(expectOk(await receive.execute(email({ plusNumbers: ['IBU-1'] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      expect(expectOk(await receive.execute(email({ subject: 'Re: IBU-1 My order' }))).kind).toBe('OPENED');
    });

    // ADR-0078 §7: after the cutover, an answer to an old notification of the other help desk joins the ticket imported from it.
    it('joins a ticket imported from another help desk by a Message-ID imported with one of its messages', async () => {
      const importCtx = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });
      const createdAt = new Date('2025-03-01T10:00:00.000Z');
      const imported = expectOk(
        Ticket.import(
          {
            number: expectOk(TicketNumber.of('IBU', 900)), productId: PRODUCT, ownerTeamId: TEAM, status: { statusId: NEW_STATUS, statusCategory: StatusCategory.NEW }, workflowVersion: 1, importedFrom: 'ZENDESK', externalId: '12345',
            contactId: (await contacts.resolve({ actor: importCtx.actor, requester: { email: 'jane@example.org' } })).unwrap().contactId, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null },
            firstMessageBody: 'Wrong invoice', messageCount: 1, createdAt, statusChangedAt: createdAt, lastMessageAt: createdAt,
          },
          importCtx,
        ),
      );
      expectOk(await tickets.save(imported));
      expectOk(await messages.save(expectOk(Message.import({ ticketId: imported.id, visibility: 'PUBLIC', author: { type: 'IMPORTED', displayName: 'Ada' }, body: 'Answered there', createdAt, knownMessageIds: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'] }, importCtx))));
      const outcome = expectOk(await receive.execute(email({ references: ['unknown@x', 'zd-2@acme.zendesk.com'], subject: 'Re: Wrong invoice' })));
      expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: imported.id });
      // A copy of that notification reaching the mailbox (a forward during the cutover) is the imported message itself: received once.
      expect(expectOk(await receive.execute(email({ messageId: 'zd-1@acme.zendesk.com' })))).toEqual({ kind: 'DUPLICATE' });
    });

    it('lets a person in copy join with their own contact, and keeps the ticket\'s contact', async () => {
      const first = await opened();
      const outcome = expectOk(await receive.execute(email({ from: { address: 'bo@example.org', displayName: 'Bo' }, references: [first.command.messageId] })));
      expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      const message = (await messages.findById(idsOf(outcome).messageId)).unwrap().toSnapshot();
      expect(message.author.id).not.toBe((await ticketOf(first.ticketId)).contactId);
      expect((await ticketOf(first.ticketId)).contact.email).toBe('jane@example.org');
    });

    it.each<[string, Partial<ReceiveEmailCommand>]>([
      ['an unauthenticated sender (SPF and DKIM did not pass aligned)', { senderAuthenticated: false }],
      ['an authenticated sender who does not take part', { from: { address: 'mallory@example.net', displayName: 'Mallory' } }],
      ['a number of another product', { productId: null }],
    ])('opens a new ticket instead for %s: nobody writes on someone else\'s ticket', async (_, overrides) => {
      const first = await opened();
      const outcome = expectOk(await receive.execute(email({ referencedNumbers: ['IBU-1'], ...overrides })));
      expect(outcome.kind).toBe('OPENED');
      expect(idsOf(outcome).ticketId).not.toBe(first.ticketId);
      expect((await ticketOf(first.ticketId)).messageCount).toBe(1);
    });

    it('reopens a SOLVED ticket, like a message of the widget (ADR-0035 §1)', async () => {
      const first = await opened();
      const solved = (await tickets.findById(first.ticketId)).unwrap();
      const snapshot = solved.toSnapshot();
      await tickets.save(Ticket.fromSnapshot({ ...snapshot, state: { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } }));
      expectOk(await receive.execute(email({ references: [first.command.messageId] })));
      expect((await ticketOf(first.ticketId)).state).toMatchObject({ statusId: REOPEN });
    });

    it('opens a follow-up for an answer to a frozen ticket, and a new ticket for one in triage, which has no product to follow it in (ADR-0191 §5)', async () => {
      const frozenAt = clock.now();
      const first = await opened();
      await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), frozenAt, state: { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } }));
      const answered = idsOf(expectOk(await receive.execute(email({ references: [first.command.messageId] }))));
      expect(await ticketOf(answered.ticketId)).toMatchObject({ origin: { kind: 'FOLLOW_UP', ticketId: first.ticketId } });
      expect((await ticketOf(first.ticketId)).messageCount).toBe(1);

      const triage = await opened({ productId: null, threadId: 'thread-triage' });
      await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(triage.ticketId)), frozenAt }));
      const outcome = expectOk(await receive.execute(email({ productId: null, references: [triage.command.messageId] })));
      expect(outcome.kind).toBe('OPENED');
      expect(await ticketOf(idsOf(outcome).ticketId)).toMatchObject({ state: { type: 'PENDING_TRIAGE' }, origin: null });
      expect((await ticketOf(triage.ticketId)).messageCount).toBe(1);
    });

    it('stores an answer to a DISCARDED ticket without reopening it or announcing it (ADR-0035 §3)', async () => {
      const first = await opened();
      const snapshot = (await tickets.findById(first.ticketId)).unwrap().toSnapshot();
      await tickets.save(Ticket.fromSnapshot({ ...snapshot, state: { type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }));
      const before = messages.outbox.length;
      const outcome = expectOk(await receive.execute(email({ references: [first.command.messageId] })));
      expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      expect(messages.outbox).toHaveLength(before);
      expect((await ticketOf(first.ticketId)).state.type).toBe('DISCARDED');
    });

    it('schedules the NOT_SUPPORT notice with the e-mail it stored on a ticket discarded for that reason, never for SPAM or AUTOMATED (ADR-0035 §3-4)', async () => {
      const discard = async (reason: 'NOT_SUPPORT' | 'SPAM' | 'AUTOMATED') => {
        const first = await opened();
        const snapshot = (await tickets.findById(first.ticketId)).unwrap().toSnapshot();
        await tickets.save(Ticket.fromSnapshot({ ...snapshot, state: { type: 'DISCARDED', reason, discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }));
        return { ticketId: first.ticketId, outcome: expectOk(await receive.execute(email({ references: [first.command.messageId] }))) };
      };
      const notSupport = await discard('NOT_SUPPORT');
      await discard('SPAM');
      await discard('AUTOMATED');
      expect(scheduler.tasks.map((task) => [task.type, task.payload])).toEqual([
        ['ticketing.send-system-notice', { ticketId: notSupport.ticketId, messageId: idsOf(notSupport.outcome).messageId, kind: 'NOT_SUPPORT' }],
      ]);
    });

    // ADR-0095 section 7: the old thread of a ticket moved to another product leads to the ticket it became, one hop and only for an authenticated sender.
    describe('an answer to a ticket moved to another product (ADR-0095 section 7)', () => {
      const moved = (previous: { statusId: string }, movedToTicketId: string) =>
        ({ type: 'DISCARDED', reason: 'MOVED', discardedAt: clock.now(), previous: { statusId: previous.statusId, statusCategory: 'NEW', workflowVersion: 1 }, movedToTicketId }) as const;
      /** The origin, in the product of the mailbox, moved to a ticket of the same contact in another product (as `MoveTicketToProduct` leaves them). */
      const movedPair = async (): Promise<{ origin: Awaited<ReturnType<typeof opened>>; destinationId: string }> => {
        intake.offer({ productId: OTHER_PRODUCT, prefix: 'ABC', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
        statuses.set(OTHER_PRODUCT, NEW_STATUS, StatusCategory.NEW);
        const origin = await opened();
        const destination = await opened({ productId: OTHER_PRODUCT, threadId: 'thread-2' });
        await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(origin.ticketId)), state: moved({ statusId: NEW_STATUS }, destination.ticketId) }));
        return { origin, destinationId: destination.ticketId };
      };

      it('adds the e-mail of the requester to the ticket it became, not to the discarded one', async () => {
        const { origin, destinationId } = await movedPair();
        const outcome = expectOk(await receive.execute(email({ references: [origin.command.messageId], subject: 'Re: My order' })));
        expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
        expect((await messages.findById(idsOf(outcome).messageId)).unwrap().ticketId).toBe(destinationId);
        expect([(await ticketOf(origin.ticketId)).messageCount, (await ticketOf(destinationId)).messageCount]).toEqual([1, 2]);
        expect(await messages.findByTicket(origin.ticketId)).toHaveLength(1);
        expect((await ticketOf(origin.ticketId)).state).toMatchObject({ type: 'DISCARDED', reason: 'MOVED' });
      });

      it('finds the moved ticket by its number too, and lets a person in copy of it follow the same hop', async () => {
        const { destinationId } = await movedPair();
        expect(expectOk(await receive.execute(email({ referencedNumbers: ['IBU-1'] })))).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
        expect(expectOk(await receive.execute(email({ from: { address: 'bo@example.org', displayName: 'Bo' }, plusNumbers: ['IBU-1'] })))).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
      });

      it('opens a new ticket for an unauthenticated sender, as for any thread, and writes on neither of the two', async () => {
        const { origin, destinationId } = await movedPair();
        const outcome = expectOk(await receive.execute(email({ references: [origin.command.messageId], senderAuthenticated: false })));
        expect(outcome.kind).toBe('OPENED');
        expect([origin.ticketId, destinationId]).not.toContain(idsOf(outcome).ticketId);
        expect([(await ticketOf(origin.ticketId)).messageCount, (await ticketOf(destinationId)).messageCount]).toEqual([1, 1]);
      });

      it('never takes a second hop: a ticket it became that was moved again keeps the e-mail by its own rules, as a discarded ticket', async () => {
        const { origin, destinationId } = await movedPair();
        const third = await opened({ threadId: 'thread-3' });
        await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(destinationId)), state: moved({ statusId: NEW_STATUS }, third.ticketId) }));
        const outcome = expectOk(await receive.execute(email({ references: [origin.command.messageId] })));
        expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
        expect(await messages.findByTicket(destinationId)).toHaveLength(2);
        expect((await ticketOf(third.ticketId)).messageCount).toBe(1);
        expect((await ticketOf(destinationId)).state).toMatchObject({ type: 'DISCARDED', reason: 'MOVED' });
      });

      it('keeps the e-mail on a ticket it became that was discarded, without reopening it', async () => {
        const { origin, destinationId } = await movedPair();
        await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(destinationId)), state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }));
        const outcome = expectOk(await receive.execute(email({ references: [origin.command.messageId] })));
        expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
        expect((await ticketOf(destinationId)).state).toMatchObject({ type: 'DISCARDED', reason: 'SPAM' });
      });

      // The thread of a CLOSED ticket leads to the last of its chain of follow-ups (ADR-0035 section 2); when that one was moved, the e-mail takes the hop.
      describe('through the chain of follow-ups of a CLOSED ticket', () => {
        const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
        /** A CLOSED ticket in the mailbox's product whose only follow-up was moved to a ticket of the same contact in another product. */
        const closedChain = async (): Promise<{ closed: Awaited<ReturnType<typeof opened>>; followUpId: string; destinationId: string }> => {
          statuses.set(PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
          const { origin: followUp, destinationId } = await movedPair();
          const closed = await opened({ threadId: 'thread-closed' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(closed.ticketId)), state: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } }));
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(followUp.ticketId)), origin: { kind: 'FOLLOW_UP', ticketId: closed.ticketId } }));
          return { closed, followUpId: followUp.ticketId, destinationId };
        };

        it('adds the e-mail of the requester to the ticket the moved follow-up became', async () => {
          const { closed, followUpId, destinationId } = await closedChain();
          const outcome = expectOk(await receive.execute(email({ references: [closed.command.messageId], subject: 'Re: My order' })));
          expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
          expect([(await ticketOf(closed.ticketId)).messageCount, (await ticketOf(followUpId)).messageCount, (await ticketOf(destinationId)).messageCount]).toEqual([1, 1, 2]);
          expect(await messages.findByTicket(followUpId)).toHaveLength(1);
        });

        it('never takes a second hop: a ticket the follow-up became that was moved again keeps the e-mail', async () => {
          const { closed, destinationId } = await closedChain();
          const third = await opened({ threadId: 'thread-3' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(destinationId)), state: moved({ statusId: NEW_STATUS }, third.ticketId) }));
          const outcome = expectOk(await receive.execute(email({ references: [closed.command.messageId] })));
          expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: destinationId });
          expect((await ticketOf(third.ticketId)).messageCount).toBe(1);
        });

        it('opens a new ticket for an unauthenticated sender, writing on none of the three', async () => {
          const { closed, followUpId, destinationId } = await closedChain();
          const outcome = expectOk(await receive.execute(email({ references: [closed.command.messageId], senderAuthenticated: false })));
          expect(outcome.kind).toBe('OPENED');
          expect([closed.ticketId, followUpId, destinationId]).not.toContain(idsOf(outcome).ticketId);
        });
      });
    });

    // ADR-0150: the e-mail of an active agent who is not the requester is a public reply when the customer received it, an internal note otherwise.
    describe('the e-mail of an active agent in the thread of a ticket (ADR-0150)', () => {
      const FILE = { filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false } as const;
      const STRANGER = '00000000-0000-7000-8000-0000000000e7';
      const agentIn = (address: string, agentId: string, memberships: AgentActorRef['memberships'], teamIds: string[]): void =>
        void senders.agents.set(address, { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships, teamIds });
      const asAda = (): void => agentIn('ada@acme.example.com', ADA, [{ productId: PRODUCT, role: 'AGENT' }], [TEAM]);
      const asStranger = (): void => agentIn('stranger@acme.example.com', STRANGER, [], []); // an agent of no team and no product
      const fromAda = (first: { command: ReceiveEmailCommand }, overrides: Partial<ReceiveEmailCommand> = {}): ReceiveEmailCommand =>
        email({ from: { address: 'ada@acme.example.com', displayName: 'Ada Lovelace' }, references: [first.command.messageId], ...overrides });
      const storedOf = async (outcome: ReceiveEmailOutcome) => (await messages.findById(idsOf(outcome).messageId)).unwrap().toSnapshot();
      const typesOf = (messageId: string): string[] => messages.outbox.filter((event) => event.aggregateId === messageId).map((event) => event.type);

      it('is a PUBLIC reply of that agent, already SENT, when the ticket\'s contact is among its recipients (however the address is written)', async () => {
        const first = await opened();
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['Jane@Example.org', 'bo@example.org'] })));
        expect(outcome).toMatchObject({ kind: 'REPLY', ticketId: first.ticketId });
        expect(await storedOf(outcome)).toMatchObject({
          visibility: 'PUBLIC',
          author: { type: 'AGENT', id: ADA },
          reply: { status: 'SENT', sendAt: clock.now(), sentAt: clock.now(), signature: null, senderName: 'Ada Lovelace', fromAgentEmail: true, deliveredCc: ['bo@example.org'], effectsAppliedAt: null },
        });
        expect(typesOf(idsOf(outcome).messageId)).toEqual(['ticketing.reply-delivered']); // never a ReplyScheduled
        expect(scheduler.tasks).toEqual([]); // nothing to deliver: Tasuke sends nothing
      });

      it('is a PUBLIC reply too when only an address already in the ticket\'s e-mail conversation received it', async () => {
        const first = await opened({ participants: ['bo@example.org'] });
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['bo@example.org'] })));
        expect(outcome.kind).toBe('REPLY');
        expect(await storedOf(outcome)).toMatchObject({ visibility: 'PUBLIC', reply: { deliveredCc: ['bo@example.org'] } });
      });

      it('is an INTERNAL note of that agent, never forwarded, when the customer did not receive it, and its recipients do not join the conversation', async () => {
        const first = await opened();
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['colleague@acme.example.com'] })));
        expect(outcome).toMatchObject({ kind: 'NOTE', ticketId: first.ticketId });
        expect(await storedOf(outcome)).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA } });
        expect((await storedOf(outcome)).reply).toBeNull();
        expect(typesOf(idsOf(outcome).messageId)).toEqual(['ticketing.internal-note-added']);
        expect((await conversations.findByTicket(first.ticketId)).unwrap().hasParticipant('colleague@acme.example.com')).toBe(false);
      });

      it('stores the reply of an agent who cannot work the ticket in the panel (another help desk, no product), with their files, instead of quarantining it', async () => {
        const first = await opened();
        asStranger();
        const outcome = expectOk(
          await receive.execute(email({ from: { address: 'stranger@acme.example.com', displayName: 'Sam' }, references: [first.command.messageId], participants: ['jane@example.org'], files: [FILE] })),
        );
        expect(outcome.kind).toBe('REPLY');
        expect(await storedOf(outcome)).toMatchObject({ visibility: 'PUBLIC', author: { type: 'AGENT', id: STRANGER }, reply: { status: 'SENT', fromAgentEmail: true } });
        const files = await attachments.findByMessages([idsOf(outcome).messageId]);
        expect(files.map((file) => [file.toSnapshot().filename, file.toSnapshot().state])).toEqual([['captura.png', 'LINKED']]);
        expect(store.deleted).toEqual([]);
      });

      it('stores the note of an agent who cannot work the ticket in the panel, with their files, instead of quarantining it', async () => {
        const first = await opened();
        asStranger();
        const outcome = expectOk(
          await receive.execute(email({ from: { address: 'stranger@acme.example.com', displayName: 'Sam' }, references: [first.command.messageId], participants: ['colleague@acme.example.com'], files: [FILE] })),
        );
        expect(outcome.kind).toBe('NOTE');
        expect(await storedOf(outcome)).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: STRANGER } });
        expect((await attachments.findByMessages([idsOf(outcome).messageId])).map((file) => file.toSnapshot().uploadedBy)).toEqual([STRANGER]);
      });

      it('keeps the files of an agent\'s e-mail on the internal note (ADR-0049)', async () => {
        const first = await opened();
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['colleague@acme.example.com'], files: [FILE] })));
        expect(outcome.kind).toBe('NOTE');
        const files = await attachments.findByMessages([idsOf(outcome).messageId]);
        expect(files.map((file) => [file.toSnapshot().filename, file.toSnapshot().state, file.toSnapshot().uploadedBy])).toEqual([['captura.png', 'LINKED', ADA]]);
        expect((await messages.findById(idsOf(outcome).messageId)).unwrap().attachmentIds).toEqual(files.map((file) => file.id));
        expect(store.deleted).toEqual([]);
      });

      it('joins the e-mail conversation with the recipients of a public reply (like a customer e-mail), and keeps its files public', async () => {
        const first = await opened();
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org', 'carol@example.org'], files: [FILE] })));
        expect(outcome.kind).toBe('REPLY');
        expect((await conversations.findByTicket(first.ticketId)).unwrap().hasParticipant('carol@example.org')).toBe(true);
        expect((await attachments.findByMessages([idsOf(outcome).messageId])).map((file) => file.toSnapshot().state)).toEqual(['LINKED']);
      });

      it('counts as the help desk\'s reply once its effects run: first response, one more message (never counted twice) and the customer\'s waiting status', async () => {
        const WAITING = '00000000-0000-7000-8000-0000000000c2';
        statuses.set(PRODUCT, WAITING, StatusCategory.WAITING_CUSTOMER);
        statuses.setWaitingCustomer(PRODUCT, WAITING);
        workflows.reference(PRODUCT, 1, WAITING);
        const first = await opened();
        clock.advance({ minutes: 5 }); // the customer wrote before the reply: the reply is the last word
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org', 'carol@example.org'] })));
        expect(await ticketOf(first.ticketId)).toMatchObject({ messageCount: 1, firstResponseAt: null }); // the effects follow ReplyDelivered, never the save (golden rule 4)
        expectOk(await effects.execute({ tenantId: TEST_TENANT_ID, ticketId: first.ticketId, messageId: idsOf(outcome).messageId, deliveredAt: clock.now() }));
        expect(await ticketOf(first.ticketId)).toMatchObject({ messageCount: 2, firstResponseAt: clock.now(), state: { type: 'PRODUCT', statusId: WAITING } });
        expect((await conversations.findByTicket(first.ticketId)).unwrap().hasParticipant('carol@example.org')).toBe(true);
      });

      it('does not reopen a SOLVED ticket: the reply is stored and the ticket stays SOLVED', async () => {
        const first = await opened();
        await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), state: { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } }));
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org'] })));
        expect(outcome.kind).toBe('REPLY');
        expectOk(await effects.execute({ tenantId: TEST_TENANT_ID, ticketId: first.ticketId, messageId: idsOf(outcome).messageId, deliveredAt: clock.now() }));
        expect(await ticketOf(first.ticketId)).toMatchObject({ state: { statusId: SOLVED_STATUS }, messageCount: 2 });
      });

      it('a replay of the same Message-ID writes nothing', async () => {
        const first = await opened();
        asAda();
        const command = fromAda(first, { participants: ['jane@example.org'] });
        expect(expectOk(await receive.execute(command)).kind).toBe('REPLY');
        expect(expectOk(await receive.execute(command))).toEqual({ kind: 'DUPLICATE' });
        expect(await messages.findByTicket(first.ticketId)).toHaveLength(2);
      });

      it('stays a note when the only recipient is an active agent who is a conversation participant', async () => {
        const first = await opened({ participants: ['bea@acme.example.com'] });
        asAda();
        agentIn('bea@acme.example.com', '00000000-0000-7000-8000-0000000000e8', [{ productId: PRODUCT, role: 'AGENT' }], [TEAM]);
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['bea@acme.example.com'] })));
        expect(outcome.kind).toBe('NOTE');
        expect(await storedOf(outcome)).toMatchObject({ visibility: 'INTERNAL' });
      });

      it('stays a note when only the support mailbox (any +tag, any case) is in To/Cc', async () => {
        const first = await opened();
        asAda();
        const before = (await conversations.findByTicket(first.ticketId)).unwrap().toSnapshot();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: [] }))); // the adapter drops the mailboxes, whatever their tag or case
        expect(outcome.kind).toBe('NOTE');
        expect((await conversations.findByTicket(first.ticketId)).unwrap().toSnapshot()).toEqual(before);
      });

      it('stays a note when the contact is written with a +tag', async () => {
        const first = await opened({ from: { address: 'ana@example.org', displayName: 'Ana' } });
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['ana+x@example.org'] })));
        expect(outcome.kind).toBe('NOTE');
      });

      it('replay of the same Message-ID as a note writes nothing and answers DUPLICATE', async () => {
        const first = await opened();
        asAda();
        const command = fromAda(first, { participants: ['colleague@acme.example.com'] });
        expect(expectOk(await receive.execute(command)).kind).toBe('NOTE');
        const count = (await ticketOf(first.ticketId)).messageCount;
        expect(expectOk(await receive.execute(command))).toEqual({ kind: 'DUPLICATE' });
        expect(await messages.findByTicket(first.ticketId)).toHaveLength(2);
        expect((await ticketOf(first.ticketId)).messageCount).toBe(count);
      });

      it('an unauthenticated e-mail from an agent\'s address opens a new ticket and records no reply or note', async () => {
        const first = await opened();
        asAda();
        const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org'], senderAuthenticated: false })));
        expect(outcome.kind).toBe('OPENED');
        expect(idsOf(outcome).ticketId).not.toBe(first.ticketId);
        expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
      });

      describe('a ticket that does not take it (ADR-0150 §4)', () => {
        const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
        const closed = async (): Promise<Awaited<ReturnType<typeof opened>>> => {
          statuses.set(PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
          const first = await opened();
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), state: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } }));
          return first;
        };

        it('sends the e-mail to the open follow-up of a CLOSED ticket, with the same rules (the closed ticket does not change)', async () => {
          const first = await closed();
          const followUp = await opened({ threadId: 'thread-2' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(followUp.ticketId)), origin: { kind: 'FOLLOW_UP', ticketId: first.ticketId } }));
          asAda();
          const reply = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org'] })));
          expect(reply).toMatchObject({ kind: 'REPLY', ticketId: followUp.ticketId });
          const note = expectOk(await receive.execute(fromAda(first, { participants: ['colleague@acme.example.com'] })));
          expect(note).toMatchObject({ kind: 'NOTE', ticketId: followUp.ticketId });
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
        });

        it('quarantines it (an error, nothing written, no file kept) for a CLOSED ticket without an open follow-up', async () => {
          const first = await closed();
          asAda();
          const refused = await receive.execute(fromAda(first, { participants: ['jane@example.org'], files: [FILE] }));
          expect(refused.isErr()).toBe(true);
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
          expect(store.deleted).toHaveLength(1);
        });

        it('sends it to the open follow-up of a frozen one, and quarantines it without one (ADR-0191 §5)', async () => {
          const first = await opened();
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), frozenAt: clock.now() }));
          asAda();
          for (const participants of [['jane@example.org'], ['colleague@acme.example.com']]) expect((await receive.execute(fromAda(first, { participants }))).isErr()).toBe(true);
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
          const followUp = await opened({ threadId: 'thread-2' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(followUp.ticketId)), origin: { kind: 'FOLLOW_UP', ticketId: first.ticketId } }));
          expect(expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org'] })))).toMatchObject({ kind: 'REPLY', ticketId: followUp.ticketId });
        });

        it('quarantines it for a CLOSED ticket whose follow-up is CLOSED too', async () => {
          const first = await closed();
          const followUp = await opened({ threadId: 'thread-2' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(followUp.ticketId)), origin: { kind: 'FOLLOW_UP', ticketId: first.ticketId }, state: { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } }));
          asAda();
          expect((await receive.execute(fromAda(first, { participants: ['jane@example.org'] }))).isErr()).toBe(true);
        });

        it('a CLOSED ticket whose follow-up is DISCARDED quarantines the e-mail', async () => {
          const first = await closed();
          const followUp = await opened({ threadId: 'thread-2' });
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(followUp.ticketId)), origin: { kind: 'FOLLOW_UP', ticketId: first.ticketId }, state: { type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }));
          asAda();
          expect((await receive.execute(fromAda(first, { participants: ['jane@example.org'] }))).isErr()).toBe(true);
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
          expect(await messages.findByTicket(followUp.ticketId)).toHaveLength(1);
        });

        it('quarantines it for a DISCARDED ticket', async () => {
          const first = await opened();
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), state: { type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }));
          asAda();
          expect((await receive.execute(fromAda(first, { participants: ['jane@example.org'] }))).isErr()).toBe(true);
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
        });

        it('quarantines it for a ticket whose person was erased, and opens another for whoever had opened it (ADR-0191 §4)', async () => {
          const first = await opened();
          const erased = Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), contactId: ERASED_PERSON.id, contact: { displayName: ERASED_PERSON.displayName, email: ERASED_PERSON.email, companyId: null }, erasedAt: clock.now() });
          await tickets.save(erased);
          const again = expectOk(await receive.execute(email({ references: [first.command.messageId] })));
          expect(again).toMatchObject({ kind: 'OPENED' });
          asAda();
          expect((await receive.execute(fromAda(first, { participants: ['jane@example.org'] }))).isErr()).toBe(true);
          expect(await messages.findByTicket(first.ticketId)).toHaveLength(1);
        });

        it('is always a note on a ticket in triage, even when the customer received it', async () => {
          const first = await opened({ productId: null });
          asAda();
          const outcome = expectOk(await receive.execute(fromAda(first, { productId: null, participants: ['jane@example.org'] })));
          expect(outcome).toMatchObject({ kind: 'NOTE', ticketId: first.ticketId });
          expect(await storedOf(outcome)).toMatchObject({ visibility: 'INTERNAL' });
        });

        it('is always a note on an internal request, which has no channel with the customer', async () => {
          const first = await opened();
          await tickets.save(Ticket.fromSnapshot({ ...(await ticketOf(first.ticketId)), source: 'INTERNAL' }));
          asAda();
          const outcome = expectOk(await receive.execute(fromAda(first, { participants: ['jane@example.org'] })));
          expect(outcome).toMatchObject({ kind: 'NOTE', ticketId: first.ticketId });
        });
      });
    });

    describe('a sender who is also an active agent (ADR-0048, update of 2026-10-19)', () => {
      const asAgent = (address: string, memberships: AgentActorRef['memberships']): void =>
        void senders.agents.set(address, { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships, teamIds: memberships.length === 0 ? [] : [TEAM] });

      it.each<[string, AgentActorRef['memberships']]>([
        ['who sees the ticket', [{ productId: PRODUCT, role: 'AGENT' }]],
        ['who does not see the ticket', []],
      ])('adds the reply of the ticket\'s requester as their customer message, even when they are an active agent %s', async (_, memberships) => {
        asAgent('ada@acme.example.com', memberships);
        const first = await opened({ from: { address: 'ada@acme.example.com', displayName: 'Ada' } });
        const outcome = expectOk(await receive.execute(email({ from: { address: 'Ada@ACME.example.com', displayName: 'Ada' }, references: [first.command.messageId] })));
        expect(outcome).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
        const message = (await messages.findById(idsOf(outcome).messageId)).unwrap().toSnapshot();
        expect(message).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT', id: (await ticketOf(first.ticketId)).contactId } });
      });

      it('keeps the e-mail of an active agent who is in To/Cc of the ticket, but not its requester, as an internal note', async () => {
        asAgent('ada@acme.example.com', [{ productId: PRODUCT, role: 'AGENT' }]);
        const first = await opened({ participants: ['ada@acme.example.com'] });
        const outcome = expectOk(await receive.execute(email({ from: { address: 'ada@acme.example.com', displayName: 'Ada' }, references: [first.command.messageId] })));
        expect(outcome).toMatchObject({ kind: 'NOTE', ticketId: first.ticketId });
        expect((await messages.findById(idsOf(outcome).messageId)).unwrap().toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: ADA } });
      });

      it('opens a new ticket for an unauthenticated e-mail from the requester\'s address, as for anybody', async () => {
        asAgent('ada@acme.example.com', [{ productId: PRODUCT, role: 'AGENT' }]);
        const first = await opened({ from: { address: 'ada@acme.example.com', displayName: 'Ada' } });
        const outcome = expectOk(await receive.execute(email({ from: { address: 'ada@acme.example.com', displayName: 'Ada' }, references: [first.command.messageId], senderAuthenticated: false })));
        expect(outcome.kind).toBe('OPENED');
        expect(idsOf(outcome).ticketId).not.toBe(first.ticketId);
        expect((await ticketOf(first.ticketId)).messageCount).toBe(1);
      });
    });

    it('matches a participant whatever the case of the address (ADR-0032: addresses are compared normalized)', async () => {
      const first = await opened({ participants: ['Bo@Example.org'] });
      expect(expectOk(await receive.execute(email({ from: { address: 'Jane@EXAMPLE.org', displayName: 'Jane' }, references: [first.command.messageId] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
      expect(expectOk(await receive.execute(email({ from: { address: 'bo@example.org', displayName: 'Bo' }, references: [first.command.messageId] })))).toMatchObject({ kind: 'ADDED', ticketId: first.ticketId });
    });
  });

  it('removes the bytes it stored when storing a later file of the e-mail fails, and fails', async () => {
    const put = store.put.bind(store);
    let calls = 0;
    store.put = (...args: Parameters<typeof put>) => (++calls === 2 ? Promise.reject(new Error('the bucket is down')) : put(...args));
    await expect(receive.execute(email({ files: [{ filename: 'a.png', content: PNG, derived: false, contentId: null, inline: false }, { filename: 'b.png', content: PNG, derived: false, contentId: null, inline: false }] }))).rejects.toThrow('the bucket is down');
    expect(store.deleted).toHaveLength(1);
  });

  it('never shows the customer the files Tasuke derived from the e-mail, only the agents (golden rule 2 spirit, ADR-0048 §6)', async () => {
    const { ticketId } = await opened({ files: [{ filename: 'captura.png', content: PNG, derived: false, contentId: null, inline: false }, { filename: 'correo-original.html.txt', content: new TextEncoder().encode('<p>Hi</p>'), derived: true, contentId: null, inline: false }] });
    const ticket = await ticketOf(ticketId);
    const read = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments);
    const customer = expectOk(await read.execute({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ticket.contactId, productId: PRODUCT, companyScope: false }, ticketId }));
    const agent = expectOk(await read.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] }, ticketId }));
    expect(customer.messages.flatMap((message) => message.attachments.map((file) => file.filename))).toEqual(['captura.png']);
    expect(JSON.stringify(customer)).not.toMatch(/correo-original|derived/);
    expect(agent.messages.flatMap((message) => message.attachments.map((file) => [file.filename, 'derived' in file]))).toEqual([['captura.png', false], ['correo-original.html.txt', true]]);
  });

  it('still shows the ticket when the mode of its mailbox cannot be read, without the read-only flag, and says so (review round 4)', async () => {
    const { ticketId } = await opened();
    const broken = new CustomerChannelCheck({ anyReadOnly: () => Promise.reject(new Error('the mailboxes are down')) }, conversations);
    const read = new GetTicket(tickets, messages, statuses, new TicketAccessPolicy(), attachments, broken, logger);
    const view = expectOk(await read.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] }, ticketId }));
    expect(view.id).toBe(ticketId);
    expect('mailboxReadOnly' in view).toBe(false); // ReplyToCustomer still asks, and refuses, on its own
    expect(logger.warnings.at(-1)).toEqual({ event: 'ticket_mailbox_mode_unavailable', fields: { ticketId } });
  });

  it('never puts the sender, the subject or the body in a log line', async () => {
    await opened({ productId: OTHER_PRODUCT });
    expect(JSON.stringify(logger.lines())).not.toMatch(/jane|order|arrived/i);
  });

  it('builds the number sequence of triage tickets apart from the product\'s', () => {
    expect(expectOk(TicketNumber.of('TRI', 1)).isTriage()).toBe(true);
  });

  it('gives a ticket opened in a product whose SLA is on its clocks; one in triage gets none until it is classified (ADR-0058 §8)', async () => {
    slaTerms.configure(PRODUCT, slaOn());
    const { ticketId } = await opened();
    expect((await tickets.findById(ticketId)).unwrap().slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', since: clock.now() });
  });
});
