import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FILES } from '../../../../test/support/files.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { MessageBodyFormat } from '../../../shared/kernel/message-body.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentScanUnavailableError,
  AttachmentTooLargeError,
  AttachmentTypeNotAllowedError,
  AttachmentUploadNotAllowedError,
  InvalidAttachmentError,
  InvalidMessageDataError,
  InvalidMessageMarkdownError,
  ReplyDeliveryStateError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { AddInternalNote } from '../add-internal-note.js';
import { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import { GetTicket } from '../get-ticket.js';
import { DELIVER_REPLY_TASK } from '../reply-delivery-task.js';
import { Message } from '../../domain/message.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { PURGE_PENDING_ATTACHMENTS_TASK, PurgePendingAttachments } from '../pending-attachments-purge.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import type { MalwareScanner } from '../ports/malware.scanner.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { UploadAttachment } from '../upload-attachment.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SAM = '00000000-0000-7000-8000-0000000000e3';
const BOB = '00000000-0000-7000-8000-0000000000e4';
const MIB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const agent = (agentId: string, role: 'AGENT' | 'SUPERVISOR', teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const grace = agent(GRACE, 'AGENT', [TEAM]);
const sam = agent(SAM, 'SUPERVISOR', []);
const bob = agent(BOB, 'AGENT', ['00000000-0000-7000-8000-0000000000b9'], OTHER_PRODUCT);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

class FixedScanner implements MalwareScanner {
  status: ScanStatus | Error = ScanStatus.NOT_SCANNED;
  scanned = 0;
  lastId: string | undefined;
  scan(_content: Uint8Array, attachmentId: string): Promise<ScanStatus> {
    this.scanned += 1;
    this.lastId = attachmentId;
    return this.status instanceof Error ? Promise.reject(this.status) : Promise.resolve(this.status);
  }
}

describe('attachments of messages (ADR-0049)', () => {
  const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const access = new TicketAccessPolicy();
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let scanner: FixedScanner;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let limits: AttachmentLimitsConfig;
  let productSettings: Parameters<FakeReplySettingsDirectory['set']>[2];
  let ticketId: string;

  const upload = (actor: ActorRef, filename: string, content: Uint8Array, onTicket = ticketId) =>
    new UploadAttachment({ tickets, access, attachments, store, scanner, scheduler, contexts, limits, allowedTypes: DEFAULT_ATTACHMENT_TYPES }).execute({ actor, ticketId: onTicket, filename, content });
  const uploaded = async (actor: ActorRef = ada, filename = 'captura.png', content: Uint8Array = FILES.png): Promise<string> => expectOk(await upload(actor, filename, content)).attachmentId;
  const note = (actor: ActorRef, body: string, attachmentIds: readonly string[], bodyFormat: MessageBodyFormat = 'PLAIN') => {
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    return new AddInternalNote(tickets, messages, statuses, access, new InMemoryUnitOfWork(), contexts, { attachments, limits }).execute({ actor, ticketId, body, bodyFormat, attachmentIds });
  };
  const reply = (actor: ActorRef, body: string, attachmentIds: readonly string[], bodyFormat: MessageBodyFormat = 'PLAIN') => {
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme Billing', productSettings);
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    const agents = new FakeAgentDirectory();
    agents.set(ADA, 'Ada Lovelace');
    agents.set(GRACE, 'Grace Hopper');
    return new ReplyToCustomer({ tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, attachments, limits }).execute({ actor, ticketId, body, bodyFormat, attachmentIds });
  };
  const cancel = (actor: ActorRef, messageId: string) => new CancelReplyDelivery({ tickets, messages, access, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, attachments }).execute({ actor, ticketId, messageId });
  const stateOf = async (attachmentId: string) => (await attachments.findById(attachmentId)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    scanner = new FixedScanner();
    scheduler = new InMemoryScheduler(ids);
    logger = new FakeAppLogger();
    limits = AttachmentLimits.DEFAULTS;
    productSettings = {};
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  describe('UploadAttachment', () => {
    it('stores the bytes and a pending row tied to the agent and the ticket, and answers what the panel shows', async () => {
      const result = expectOk(await upload(ada, 'Captura del error.png', FILES.png));
      expect(result).toEqual({ attachmentId: expect.any(String), filename: 'Captura del error.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED' });
      expect(await stateOf(result.attachmentId)).toMatchObject({ ticketId, uploadedBy: ADA, state: AttachmentState.PENDING, messageId: null, type: 'png' });
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: result.attachmentId })).toBe(true);
    });

    it('schedules the cleanup of the organization a day after the upload, one task at a time', async () => {
      await uploaded();
      clock.advance({ minutes: 5 });
      await uploaded();
      expect(scheduler.pending().filter((task) => task.type === PURGE_PENDING_ATTACHMENTS_TASK)).toEqual([
        { id: expect.any(String), type: PURGE_PENDING_ATTACHMENTS_TASK, payload: {}, runAt: new Date(clock.now().getTime() - 5 * 60_000 + DAY_MS), dedupeKey: PURGE_PENDING_ATTACHMENTS_TASK, status: 'PENDING' },
      ]);
    });

    // ADR-0072 §7: the daily expiry of the organization exists once it has a file (every linked upload was uploaded first); it only reports until a save.
    it('schedules the expiry of the organization at the first upload, one task at a time', async () => {
      const first = clock.now();
      await uploaded();
      clock.advance({ minutes: 5 });
      await uploaded();
      expect(scheduler.pending().filter((task) => task.type === EXPIRE_ATTACHMENTS_TASK)).toEqual([
        { id: expect.any(String), type: EXPIRE_ATTACHMENTS_TASK, payload: {}, runAt: first, dedupeKey: EXPIRE_ATTACHMENTS_TASK, status: 'PENDING' },
      ]);
    });

    it.each<[string, ActorRef]>([
      ['a member of the owner team', ada],
      ['a supervisor of the product', sam],
    ])('lets %s upload: whoever may write a note', async (_, actor) => {
      expectOk(await upload(actor, 'a.png', FILES.png));
    });

    it('takes none for a ticket whose data are frozen (ADR-0191 §5), and keeps nothing of it', async () => {
      await freezeTicket(tickets, ticketId);
      expect(expectErr(await upload(ada, 'captura.png', FILES.png), TicketNotModifiableError).reason).toBe('FROZEN');
      expect(scheduler.pending()).toEqual([]);
      expectErr(await upload(bob, 'a.png', FILES.png), TicketNotFoundError);
    });

    it('refuses the customer who owns the ticket, and tells anybody else the ticket does not exist', async () => {
      expectErr(await upload(customer, 'a.png', FILES.png), AttachmentUploadNotAllowedError);
      expectErr(await upload(bob, 'a.png', FILES.png), TicketNotFoundError);
      expectErr(await upload(ada, 'a.png', FILES.png, '00000000-0000-7000-8000-00000000dead'), TicketNotFoundError);
    });

    it.each<[string, string, Uint8Array, new (...args: never[]) => unknown]>([
      ['an executable named as a PDF', 'factura.pdf', FILES.exe, AttachmentTypeNotAllowedError],
      ['an HTML page', 'page.html', FILES.html, AttachmentTypeNotAllowedError],
      ['an empty file', 'vacío.txt', new Uint8Array(0), InvalidAttachmentError],
      ['a file without a name', '   ', FILES.png, InvalidAttachmentError],
    ])('refuses %s and stores nothing', async (_, filename, content, type) => {
      const result = await upload(ada, filename, content);
      expect(result.isErr()).toBe(true);
      expect(result.unwrapErr()).toBeInstanceOf(type);
      expect(attachments.snapshots()).toEqual([]);
      expect(scheduler.pending()).toEqual([]);
    });

    // ADR-0063 §7: the current assignee of another team of the product uploads and notes like the owner team, and never replies; it ends with the assignment.
    it('lets the current assignee of another team upload and link to a note, never to a reply, and refuses them once the ticket is on somebody else', async () => {
      const outsider = agent(SAM, 'AGENT', ['00000000-0000-7000-8000-0000000000b2']);
      const assignTo = async (agentId: string): Promise<void> => {
        const ticket = (await tickets.findById(ticketId)).unwrap();
        expectOk(ticket.assign(agentId, StatusCategory.OPEN, contexts.create({ actor: ada })));
        expectOk(await tickets.save(ticket));
      };
      expectErr(await upload(outsider, 'a.png', FILES.png), TicketNotFoundError);
      await assignTo(SAM);
      const forNote = await uploaded(outsider);
      expectOk(await note(outsider, '', [forNote]));
      expect(await stateOf(forNote)).toMatchObject({ state: AttachmentState.LINKED });
      const forReply = await uploaded(outsider);
      expectErr(await reply(outsider, 'see attached', [forReply]), TicketNotFoundError); // golden rule 1
      expect(await stateOf(forReply)).toMatchObject({ state: AttachmentState.PENDING });
      await assignTo(ADA);
      expectErr(await upload(outsider, 'a.png', FILES.png), TicketNotFoundError);
    });

    it('refuses a file over the per-file limit of the installation', async () => {
      limits = { ...AttachmentLimits.DEFAULTS, maxFileBytes: FILES.png.length - 1 };
      expect(expectErr(await upload(ada, 'a.png', FILES.png), AttachmentTooLargeError).scope).toBe('FILE');
    });

    it('keeps what the scanner said (NOT_SCANNED without one)', async () => {
      scanner.status = ScanStatus.INFECTED;
      const result = expectOk(await upload(ada, 'a.pdf', FILES.pdf));
      expect(result.scanStatus).toBe('INFECTED');
      expect(scanner.scanned).toBe(1);
      expect(scanner.lastId).toBe(result.attachmentId);
    });

    it('refuses the upload, to retry it, and keeps nothing while the antivirus does not answer (ADR-0193 §2)', async () => {
      scanner.status = new MalwareScannerUnavailable();
      expectErr(await upload(ada, 'a.pdf', FILES.pdf), AttachmentScanUnavailableError);
      expect([store.size(), scheduler.pending().length]).toEqual([0, 0]);
      scanner.status = ScanStatus.CLEAN;
      expect(expectOk(await upload(ada, 'a.pdf', FILES.pdf)).scanStatus).toBe('CLEAN');
    });

    it('still fails for any other fault of the scanner', async () => {
      scanner.status = new Error('a bug');
      await expect(upload(ada, 'a.pdf', FILES.pdf)).rejects.toThrow('a bug');
    });
  });

  describe('linking uploads to the message that carries them', () => {
    it('links the files of an internal note in its unit of work; the note may have no text (ADR-0049 §7)', async () => {
      const [first, second] = [await uploaded(), await uploaded(ada, 'log.txt', FILES.text)];
      const { messageId } = expectOk(await note(ada, '', [second, first]));
      expect((await messages.findById(messageId)).unwrap().toSnapshot()).toMatchObject({ visibility: 'INTERNAL', body: '', attachmentIds: [second, first] });
      expect(await stateOf(first)).toMatchObject({ state: AttachmentState.LINKED, messageId });
      expect(await stateOf(second)).toMatchObject({ state: AttachmentState.LINKED, messageId });
    });

    it('links the files of a reply to the customer', async () => {
      const file = await uploaded(ada, 'factura.pdf', FILES.pdf);
      const { messageId } = expectOk(await reply(ada, 'Adjunto la factura', [file]));
      expect((await messages.findById(messageId)).unwrap().attachmentIds).toEqual([file]);
      expect(await stateOf(file)).toMatchObject({ state: AttachmentState.LINKED, messageId });
    });

    it('still refuses a note without text and without files', async () => {
      expect(expectErr(await note(ada, '  ', []), InvalidMessageDataError).field).toBe('body');
    });

    it('refuses an upload of another agent, one already sent, and one that does not exist; and links nothing then', async () => {
      const graces = await uploaded(grace);
      const mine = await uploaded();
      expectErr(await note(ada, 'x', [mine, graces]), AttachmentNotAvailableError);
      expect(await stateOf(mine)).toMatchObject({ state: AttachmentState.PENDING });
      expectOk(await note(ada, 'first', [mine]));
      expectErr(await note(ada, 'again', [mine]), AttachmentNotAvailableError);
      expectErr(await note(ada, 'x', ['00000000-0000-7000-8000-00000000beef']), AttachmentNotFoundError);
    });

    it('refuses to send a file the scanner has not cleared (ADR-0049 §5)', async () => {
      scanner.status = ScanStatus.PENDING;
      const file = await uploaded();
      expectErr(await reply(ada, 'x', [file]), AttachmentNotAvailableError);
    });

    it('keeps a reply under 18 MB and 10 files (ADR-0049 §2)', async () => {
      limits = { ...AttachmentLimits.DEFAULTS, maxFileBytes: 10 * MIB, maxOutboundMessageBytes: FILES.pdf.length * 2 - 1 };
      const files = [await uploaded(ada, 'a.pdf', FILES.pdf), await uploaded(ada, 'b.pdf', FILES.pdf)];
      expect(expectErr(await reply(ada, 'x', files), AttachmentTooLargeError).scope).toBe('MESSAGE');
      expectOk(await note(ada, 'the same files fit in a note', files));
      limits = { ...AttachmentLimits.DEFAULTS, maxFilesPerMessage: 1 };
      expectErr(await reply(ada, 'x', [await uploaded(), await uploaded()]), TooManyAttachmentsError);
    });

    describe('the images of the signature count toward the total of a reply, where the total fails (ADR-0049 §2, ADR-0087 §7)', () => {
      const LOGO = '00000000-0000-7000-8000-00000000f001';
      const UNUSED = '00000000-0000-7000-8000-00000000f002';
      const signedWith = (size: number): void => {
        productSettings = { signature: `![Acme](attachment:${LOGO})`, signatureFiles: [{ id: LOGO, size }, { id: UNUSED, size: 50 * MIB }] };
      };
      const fittingOnlyWithRoomFor = (room: number): void => {
        limits = { ...AttachmentLimits.DEFAULTS, maxOutboundMessageBytes: FILES.pdf.length + room };
      };

      // The rollback itself needs a real transaction: `reply-size-rollback.mongo.spec.ts` sees no reply written and the file still pending.
      it('refuses a reply whose files fit only without the images, at scheduling and with no delivery task', async () => {
        fittingOnlyWithRoomFor(100);
        signedWith(101);
        const file = await uploaded(ada, 'a.pdf', FILES.pdf);

        expect(expectErr(await reply(ada, 'x', [file], 'MARKDOWN'), AttachmentTooLargeError).scope).toBe('MESSAGE');
        expect(scheduler.pending().filter((task) => task.type === DELIVER_REPLY_TASK)).toEqual([]);
      });

      it('takes a reply that fits exactly, counting only the images the signature shows', async () => {
        fittingOnlyWithRoomFor(100);
        signedWith(100);

        expectOk(await reply(ada, 'x', [await uploaded(ada, 'a.pdf', FILES.pdf)], 'MARKDOWN'));
      });

      it('counts no image for a PLAIN reply, whose signature leaves as text', async () => {
        fittingOnlyWithRoomFor(100);
        signedWith(101);

        expectOk(await reply(ada, 'x', [await uploaded(ada, 'a.pdf', FILES.pdf)]));
      });

      it('never refuses a reply without files for its signature: the agent could do nothing about it', async () => {
        limits = { ...AttachmentLimits.DEFAULTS, maxOutboundMessageBytes: 1 };
        signedWith(100);

        expectOk(await reply(ada, 'x', [], 'MARKDOWN'));
      });
    });

    it('links a file named twice once', async () => {
      const file = await uploaded();
      const { messageId } = expectOk(await note(ada, 'x', [file, file.toUpperCase()]));
      expect((await messages.findById(messageId)).unwrap().attachmentIds).toEqual([file]);
    });
  });

  describe('files shown and named inside a markdown body (ADR-0087 §2)', () => {
    it('shows an uploaded raster image inline in a note, which keeps its format', async () => {
      const image = await uploaded();
      const added = expectOk(await note(ada, `mira ![captura](attachment:${image})`, [image], 'MARKDOWN'));
      expect((await messages.findById(added.messageId)).unwrap().toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', attachmentIds: [image] });
      expect(await stateOf(image)).toMatchObject({ state: AttachmentState.LINKED, messageId: added.messageId });
    });

    it.each([
      ['a PDF', 'factura.pdf', FILES.pdf],
      ['a HEIC photo, which few browsers draw', 'foto.heic', FILES.heic],
    ])('refuses to show %s inline, and writes and links nothing', async (_, filename, content) => {
      const file = await uploaded(ada, filename, content);
      const [messagesBefore, tasksBefore] = [messages.stored().length, scheduler.pending().length];
      expect(expectErr(await reply(ada, `![adjunto](attachment:${file})`, [file], 'MARKDOWN'), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_INLINE_IMAGE');
      expect(messages.stored()).toHaveLength(messagesBefore);
      expect(await stateOf(file)).toMatchObject({ state: AttachmentState.PENDING, messageId: null });
      expect(scheduler.pending()).toHaveLength(tasksBefore);
    });

    it('names any file inline, by its name', async () => {
      const file = await uploaded(ada, 'factura.pdf', FILES.pdf);
      expectOk(await reply(ada, `adjunto [factura.pdf](attachment:${file})`, [file], 'MARKDOWN'));
    });

    it('refuses a reference to a file the message does not carry', async () => {
      const image = await uploaded();
      expect(expectErr(await note(ada, `![x](attachment:${image})`, [], 'MARKDOWN'), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_LISTED');
    });

    it.each([
      ['an image', 'captura.png', FILES.png],
      ['a PDF, without saying it is none', 'factura.pdf', FILES.pdf],
    ])("refuses to show another agent's upload, %s, as for any file it may not send", async (_, filename, content) => {
      const graces = await uploaded(grace, filename, content);
      expectErr(await reply(ada, `![x](attachment:${graces})`, [graces], 'MARKDOWN'), AttachmentNotAvailableError);
    });

    it('reads a plain body as it is: a reference-shaped text is no reference', async () => {
      const image = await uploaded();
      expectOk(await note(ada, `![x](attachment:${image}) <b>`, [], 'PLAIN'));
    });
  });

  describe('the undo of a reply with files (ADR-0008, ADR-0087)', () => {
    it('gives its files back pending, in the order the reply carried them, with what the panel shows, so that they are sent again with the edited text', async () => {
      const [image, invoice] = [await uploaded(), await uploaded(ada, 'factura.pdf', FILES.pdf)];
      const body = `mira ![captura](attachment:${image}) y [factura.pdf](attachment:${invoice})`;
      const { messageId } = expectOk(await reply(ada, body, [invoice, image], 'MARKDOWN'));

      const cancelled = expectOk(await cancel(ada, messageId));
      expect(cancelled).toEqual({
        messageId,
        body,
        bodyFormat: 'MARKDOWN',
        attachments: [
          { id: invoice, filename: 'factura.pdf', expiredAt: null, contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: ScanStatus.NOT_SCANNED },
          { id: image, filename: 'captura.png', expiredAt: null, contentType: 'image/png', size: FILES.png.length, scanStatus: ScanStatus.NOT_SCANNED },
        ],
        copyChange: { add: [], remove: [] }, // ADR-0141 §3: this reply asked nothing of the copy
        includeConversation: false,
        requestMissingFields: false,
      });
      for (const file of [image, invoice]) expect(await stateOf(file)).toMatchObject({ state: AttachmentState.PENDING, messageId: null });
      const again = expectOk(await reply(ada, `${body} (editado)`, [invoice, image], 'MARKDOWN'));
      expect(await stateOf(image)).toMatchObject({ state: AttachmentState.LINKED, messageId: again.messageId });
    });

    it('leaves the undone reply without the files it gave back, and the reply that sends them again with them', async () => {
      const file = await uploaded(ada, 'factura.pdf', FILES.pdf);
      const { messageId } = expectOk(await reply(ada, 'Adjunto la factura', [file]));
      expectOk(await cancel(ada, messageId));
      expect((await messages.findById(messageId)).unwrap().attachmentIds).toEqual([]);

      const again = expectOk(await reply(ada, 'Adjunto la factura (editado)', [file]));
      expect((await messages.findById(again.messageId)).unwrap().attachmentIds).toEqual([file]);
    });

    it('reads a reply undone before the files were let go, stored with their ids, without a file that now goes with another message', async () => {
      const file = await uploaded(ada, 'factura.pdf', FILES.pdf);
      const { messageId } = expectOk(await reply(ada, 'Adjunto la factura', [file]));
      expectOk(await cancel(ada, messageId));
      const undone = (await messages.findById(messageId)).unwrap();
      expectOk(await messages.save(Message.fromSnapshot({ ...undone.toSnapshot(), attachmentIds: [file] }))); // as staging holds it
      const again = expectOk(await reply(ada, 'Adjunto la factura (editado)', [file]));

      const statuses = new FakeStatusDirectory();
      statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
      const view = expectOk(await new GetTicket(tickets, messages, statuses, access, attachments).execute({ actor: ada, ticketId }));
      if (view.viewer !== 'AGENT') throw new Error('an agent reads the agents\' view');
      const filesOf = (id: string) => view.messages.find((message) => message.id === id)?.attachments.map((attachment) => attachment.id);
      expect(filesOf(messageId)).toEqual([]);
      expect(filesOf(again.messageId)).toEqual([file]);
    });

    it('changes no file when the undo lost its race: the reply already left', async () => {
      const file = await uploaded(ada, 'factura.pdf', FILES.pdf);
      const { messageId } = expectOk(await reply(ada, 'Adjunto la factura', [file]));
      const claimed = (await messages.findById(messageId)).unwrap();
      expectOk(claimed.startSending());
      expectOk(await messages.save(claimed));

      expectErr(await cancel(ada, messageId), ReplyDeliveryStateError);
      expect(await stateOf(file)).toMatchObject({ state: AttachmentState.LINKED, messageId });
    });

    it('answers no files for a reply without any', async () => {
      const { messageId } = expectOk(await reply(ada, 'Sin adjuntos', []));
      expect(expectOk(await cancel(ada, messageId)).attachments).toEqual([]);
    });
  });

  describe('PurgePendingAttachments (the cleanup, ADR-0049 §1)', () => {
    const purge = () => new PurgePendingAttachments({ attachments, store, clock, logger }).execute(TEST_TENANT_ID);

    it('deletes the bytes and the row of each upload nobody linked within a day, and keeps the others', async () => {
      const stale = await uploaded();
      const sent = await uploaded();
      expectOk(await note(ada, 'linked', [sent]));
      clock.advance({ minutes: 60 });
      const fresh = await uploaded();
      clock.advance({ milliseconds: DAY_MS - 60 * 60_000 });
      const outcome = await purge();
      expect((await attachments.findById(stale)).isNone()).toBe(true);
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: stale })).toBe(false);
      expect((await attachments.findById(sent)).isSome()).toBe(true);
      expect((await attachments.findById(fresh)).isSome()).toBe(true);
      expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + 60 * 60_000) }); // when the fresh one expires
      expect(logger.infos).toEqual([{ event: 'pending_attachments_purged', fields: { count: 1 } }]);
    });

    it('is idempotent and recurring: with nothing pending it looks again in a day', async () => {
      const stale = await uploaded();
      clock.advance({ milliseconds: DAY_MS });
      await purge();
      const again = await purge();
      expect(store.deleted.filter((key) => key.attachmentId === stale)).toHaveLength(1);
      expect(again).toEqual({ kind: 'RESCHEDULED', runAt: new Date(clock.now().getTime() + DAY_MS) });
    });

    it('never purges a file a message linked while it ran, and never links one it claimed', async () => {
      const file = await uploaded();
      clock.advance({ milliseconds: DAY_MS });
      expect(await attachments.claimForDeletion(file)).toBe(true); // a run claimed it and died before deleting
      expectErr(await note(ada, 'too late', [file]), AttachmentNotAvailableError);
      await purge();
      expect((await attachments.findById(file)).isNone()).toBe(true);
    });
  });
});
