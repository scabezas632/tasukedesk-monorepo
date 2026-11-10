import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeContactDirectory,
  FakeImportAgentDirectory,
  FakeImportMailboxDirectory,
  FakeOpenEscalationsReader,
  FakeProductIntakeDirectory,
  FakeProductTeamDirectory,
  FakeStatusDirectory,
  FakeTeamDirectory,
} from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { ScanStatus } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { excerptOf, Ticket } from '../../domain/ticket.js';
import type { TicketState } from '../../domain/ticket-vocabulary.js';
import { OpenTicketNotAllowedError } from '../../domain/ticketing.errors.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { ImportHistoricalTicket } from '../import-historical-ticket.js';
import { ImportAttachmentUnavailableError } from '../ports/import-attachment.source.js';
import type { ImportAttachmentSource } from '../ports/import-attachment.source.js';
import type { ImportedAttachmentRef, ImportedBodyPart, ImportedCommentRecord, ImportedTicketRecord } from '../ports/ticket-import.source.js';
import { ResyncImportedTicket } from '../resync-imported-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c7';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const SECRET_EMAIL = 'jane.doe@acme.example.com';
const SUPPORT = 'support@acme.example.com';
const CREATED = new Date('2025-03-01T10:00:00.000Z');
const IMPORTED_AT = new Date('2026-10-22T12:00:00.000Z');
const NOW = new Date('2026-11-09T12:00:00.000Z');
const at = (minutes: number): Date => new Date(CREATED.getTime() + minutes * 60_000);

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const BIG_PNG = Uint8Array.from([...PNG, ...new Array<number>(29).fill(0)]); // 45 bytes: two of them and the inline image pass the total of a message
const LIMITS: AttachmentLimitsConfig = { maxFileBytes: 64, maxInboundMessageBytes: 100, maxOutboundMessageBytes: 64, maxFilesPerMessage: 3 };

/** The files of the source by their id there; one it has no bytes for is unavailable. Records what it was asked for. */
class FakeImportAttachmentSource implements ImportAttachmentSource {
  readonly files = new Map<string, Uint8Array>();
  readonly asked: string[] = [];

  open(ref: ImportedAttachmentRef): Promise<Result<Uint8Array, ImportAttachmentUnavailableError>> {
    this.asked.push(ref.sourceId);
    const bytes = this.files.get(ref.sourceId);
    return Promise.resolve(bytes === undefined ? Err(new ImportAttachmentUnavailableError()) : Ok(bytes));
  }
}

const file = (sourceId: string, override: Partial<ImportedAttachmentRef> = {}): ImportedAttachmentRef => ({ sourceId, fileName: `file-${sourceId}.png`, contentType: 'image/png', size: PNG.length, ...override });
const inlineImage = (sourceId: string): ImportedAttachmentRef => file(sourceId, { fileName: 'image001.png', inline: true });
const TEXT = (text: string): ImportedBodyPart => ({ kind: 'TEXT', text });
const IMAGE = (sourceId: string, alt: string): ImportedBodyPart => ({ kind: 'IMAGE', sourceId, alt });

const importer: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };

const comment = (sourceId: string, override: Partial<ImportedCommentRecord> = {}): ImportedCommentRecord => ({
  sourceId,
  public: true,
  author: { kind: 'END_USER', email: SECRET_EMAIL, name: 'Jane Doe' },
  body: 'Hello',
  createdAt: at(Number(sourceId)),
  notificationMessageIds: [],
  attachments: [],
  ...override,
});

const record = (comments: readonly ImportedCommentRecord[]): ImportedTicketRecord => ({
  system: 'ZENDESK',
  sourceId: '12345',
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  statusCategory: StatusCategory.WAITING_CUSTOMER,
  subject: 'Invoice',
  priority: 'HIGH',
  mailboxAddress: SUPPORT,
  requester: { email: SECRET_EMAIL, name: 'Jane Doe' },
  createdAt: CREATED,
  statusChangedAt: at(30),
  comments,
  sideConversationCount: 0,
});

/** Ticket 12345 as an import before ADR-0105 brought it: the comments' text with its blanks as Zendesk had them, without the inline images. */
const OLD = record([
  comment('1', { body: 'Me sale esto:   \n\n\n\nGracias', attachments: [file('77')] }),
  comment('2', { author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' }, body: 'We are checking it', notificationMessageIds: ['zd-2@acme.zendesk.com'] }),
  comment('3', { public: false, author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' }, body: 'Billing   bug' }),
]);

/** The same ticket as Zendesk hands it over now (ADR-0105 §1-§4): normalized text, and the screenshot pasted in the first comment where it stood. */
const NOW_IN_ZENDESK = record([
  comment('1', { body: 'Me sale esto:\n\nGracias', layout: [TEXT('Me sale esto:\n\n'), IMAGE('88', 'Captura'), TEXT('\n\nGracias')], attachments: [file('77'), inlineImage('88')] }),
  comment('2', { author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' }, body: 'We are checking it', notificationMessageIds: ['zd-2@acme.zendesk.com'] }),
  comment('3', { public: false, author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' }, body: 'Billing bug' }),
]);

describe('ResyncImportedTicket (ADR-0106 §2-§7)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let store: InMemoryAttachmentStore;
  let attachments: InMemoryAttachmentRepository;
  let scheduler: InMemoryScheduler;
  let source: FakeImportAttachmentSource;
  let unitOfWork: InMemoryUnitOfWork;
  let clock: FakeClock;
  let imports: ImportHistoricalTicket;
  let resync: ResyncImportedTicket;
  const ids = new FakeIdGenerator();

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: HELP_DESK, statusId: NEW_STATUS, workflowVersion: 3 });
    const productTeams = new FakeProductTeamDirectory();
    productTeams.add(PRODUCT, HELP_DESK);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, WAITING, StatusCategory.WAITING_CUSTOMER);
    const agents = new FakeImportAgentDirectory();
    agents.add('ada@acme.example.com', ADA);
    const mailboxes = new FakeImportMailboxDirectory();
    mailboxes.connect(PRODUCT, SUPPORT);
    store = new InMemoryAttachmentStore();
    attachments = new InMemoryAttachmentRepository();
    scheduler = new InMemoryScheduler(ids);
    source = new FakeImportAttachmentSource();
    unitOfWork = new InMemoryUnitOfWork();
    clock = new FakeClock(IMPORTED_AT);
    const files = { attachments, store, scanner: { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) }, limits: LIMITS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, scheduler };
    const contexts = new DefaultDomainContextFactory(clock, ids);
    imports = new ImportHistoricalTicket(tickets, messages, new InMemoryTicketNumberSequence(), intake, productTeams, new FakeTeamDirectory(), statuses, new FakeContactDirectory(ids), agents, mailboxes, new InMemoryEmailConversationRepository(), files, source, new FakeOpenEscalationsReader(), unitOfWork, contexts, new FakeAppLogger());
    resync = new ResyncImportedTicket({ tickets, messages, files, attachmentSource: source, unitOfWork, contexts });
  });

  /** Imports `old` as the importer before ADR-0105 did: its messages then carry no importer version. Answers the ticket's id. */
  const importedBefore = async (old: ImportedTicketRecord = OLD): Promise<string> => {
    for (const ref of old.comments.flatMap((each) => each.attachments)) source.files.set(ref.sourceId, ref.size === BIG_PNG.length ? BIG_PNG : PNG);
    const outcome = expectOk(await imports.execute({ actor: importer, record: old }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);
    for (const message of await messages.findByTicket(outcome.ticketId)) {
      const snapshot = message.toSnapshot();
      delete snapshot.importVersion;
      expectOk(await messages.save(Message.fromSnapshot(snapshot)));
    }
    source.asked.length = 0;
    source.files.set('88', PNG);
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
    clock.advance({ milliseconds: NOW.getTime() - clock.now().getTime() });
    return outcome.ticketId;
  };
  const threadOf = async (ticketId: string) => (await messages.findByTicket(ticketId)).map((message) => ({ ...message.toSnapshot(), importVersion: message.importVersion }));
  const run = (now: ImportedTicketRecord = NOW_IN_ZENDESK, actor: ActorRef = importer) => resync.execute({ actor, record: now, correlationId: 'resync-1' });
  const moveTo = async (ticketId: string, state: TicketState) => {
    const ticket = (await tickets.findById(ticketId)).unwrap();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), state })));
  };

  describe('a ticket nobody answered in Tasuke', () => {
    it('writes each imported comment again as a new import writes it, with its inline images downloaded and in place, silently', async () => {
      const ticketId = await importedBefore();
      const [first, second, third] = await threadOf(ticketId);
      const outcome = expectOk(await run());

      expect(outcome).toEqual({ outcome: 'resynced', ticketId, number: 'IBU-1', messages: 2, images: 1, commentsNotFound: [], attachmentsSkipped: [] });
      const [one, two, three] = await threadOf(ticketId);
      const image = one?.attachmentIds[1] as string;
      expect(one).toEqual({ ...first, version: 3, bodyFormat: 'MARKDOWN', body: `Me sale esto:\n\n![Captura](attachment:${image})\n\nGracias`, attachmentIds: [first?.attachmentIds[0], image], importVersion: 2 });
      expect(two).toEqual({ ...second, version: 3, importVersion: 2 }); // nothing changed: only the version, so it is not taken again
      expect(three).toEqual({ ...third, version: 3, body: 'Billing bug', importVersion: 2 });
      expect(source.asked).toEqual(['88']); // only the inline image: the other files were imported before

      const row = (await attachments.findById(image)).unwrap().toSnapshot();
      expect(row).toMatchObject({ ticketId, messageId: first?.id, uploadedAt: NOW, filename: 'image001.png', externalId: 'zendesk:88' }); // its retention counts from now (§7); its id in Zendesk (ADR-0109 §1)
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: image })).toBe(true);
      expect(scheduler.pending().map((task) => task.type)).toContain(EXPIRE_ATTACHMENTS_TASK);
      expect([...messages.outbox, ...tickets.outbox]).toEqual([]); // no event: nothing reacts (§6)
    });

    it('takes each message once: a second run downloads nothing, adds no file and changes nothing', async () => {
      const ticketId = await importedBefore();
      expectOk(await run());
      const after = await threadOf(ticketId);
      source.asked.length = 0;

      expect(expectOk(await run())).toEqual({ outcome: 'unchanged', ticketId, number: 'IBU-1', messages: 0, images: 0, commentsNotFound: [], attachmentsSkipped: [] });
      expect(source.asked).toEqual([]);
      expect(await threadOf(ticketId)).toEqual(after);
      expect(attachments.snapshots()).toHaveLength(2);
    });

    it('leaves a message whose comment Zendesk no longer has as it is, names it, and takes it again in a later run (§5)', async () => {
      const ticketId = await importedBefore();
      const before = await threadOf(ticketId);
      const withoutSecond = record((NOW_IN_ZENDESK.comments as ImportedCommentRecord[]).filter((each) => each.sourceId !== '2'));

      expect(expectOk(await run(withoutSecond))).toMatchObject({ outcome: 'resynced', messages: 2, commentsNotFound: ['2'] });
      expect((await threadOf(ticketId))[1]).toEqual(before[1]); // its first version still: a later run tries it again
      expect(expectOk(await run())).toMatchObject({ outcome: 'unchanged', messages: 0, commentsNotFound: [] });
      expect((await threadOf(ticketId))[1]?.importVersion).toBe(2);
    });

    it('brings a redaction made in Zendesk since the import, and the excerpt of the ticket follows its first message (§3, §5)', async () => {
      const ticketId = await importedBefore(record([comment('1', { body: 'My card 4111 1111 1111 1111 was charged twice' })]));
      expect(expectOk(await run(record([comment('1', { body: 'My card ▇▇▇▇ was charged twice' })])))).toMatchObject({ outcome: 'resynced', messages: 1 });
      const ticket = (await tickets.findById(ticketId)).unwrap().toSnapshot();
      expect(ticket.excerpt).toBe(excerptOf('My card ▇▇▇▇ was charged twice'));
      expect(ticket).toMatchObject({ messageCount: 1, priority: 'HIGH', state: { type: 'PRODUCT', statusId: WAITING } }); // nothing else of the ticket changes
      expect(tickets.outbox).toEqual([]);
    });

    it('counts the files a message had for the limit of files of a message: an image over it is reported and the text stays plain', async () => {
      const ticketId = await importedBefore(record([comment('1', { body: 'Look', attachments: [file('71'), file('72'), file('73')] })]));
      const outcome = expectOk(await run(record([comment('1', { body: 'Look', layout: [TEXT('Look'), IMAGE('88', 'x')], attachments: [file('71'), file('72'), file('73'), inlineImage('88')] })])));

      expect(outcome).toMatchObject({ outcome: 'unchanged', messages: 0, images: 0, attachmentsSkipped: [{ commentSourceId: '1', fileName: 'image001.png', reason: 'too_many' }] });
      expect(source.asked).toEqual([]); // over the count: never downloaded
      expect((await threadOf(ticketId))[0]).toMatchObject({ bodyFormat: 'PLAIN', body: 'Look', importVersion: 2 });
    });

    it('counts the bytes of the files a message had for the total of a message', async () => {
      const big = (sourceId: string) => file(sourceId, { size: BIG_PNG.length });
      await importedBefore(record([comment('1', { body: 'Look', attachments: [big('71'), big('72')] })]));
      const outcome = expectOk(await run(record([comment('1', { body: 'Look', layout: [TEXT('Look'), IMAGE('88', 'x')], attachments: [big('71'), big('72'), inlineImage('88')] })])));
      expect(outcome).toMatchObject({ images: 0, attachmentsSkipped: [{ commentSourceId: '1', fileName: 'image001.png', reason: 'too_large' }] });
      expect(store.deleted).toEqual([]);
    });

    it('falls back to the plain text, with the file listed under it, when the inline file is no picture a browser draws', async () => {
      const ticketId = await importedBefore(record([comment('1', { body: 'Look   here' })]));
      const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
      source.files.set('88', pdf);
      const scan = file('88', { fileName: 'scan.pdf', contentType: 'application/pdf', size: pdf.length, inline: true });
      const outcome = expectOk(await run(record([comment('1', { body: 'Look here', layout: [TEXT('Look '), IMAGE('88', 'x'), TEXT('here')], attachments: [scan] })])));
      expect(outcome).toMatchObject({ outcome: 'resynced', messages: 1, images: 1 });
      const [message] = await threadOf(ticketId);
      expect(message).toMatchObject({ bodyFormat: 'PLAIN', body: 'Look here', attachmentIds: [expect.any(String)] });
    });

    it('reports an image the source cannot hand over, and still writes the text', async () => {
      const ticketId = await importedBefore();
      source.files.delete('88');
      const outcome = expectOk(await run());
      expect(outcome).toMatchObject({ outcome: 'resynced', messages: 2, images: 0, attachmentsSkipped: [{ commentSourceId: '1', fileName: 'image001.png', reason: 'unavailable' }] });
      expect((await threadOf(ticketId))[0]).toMatchObject({ bodyFormat: 'PLAIN', body: 'Me sale esto:\n\nGracias', importVersion: 2 });
    });
  });

  describe('a ticket a re-sync leaves alone (§2)', () => {
    it('leaves a ticket somebody wrote in from Tasuke as it is, downloading nothing', async () => {
      const ticketId = await importedBefore();
      const contexts = new DefaultDomainContextFactory(clock, ids);
      expectOk(await messages.save(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Our note' }, contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA } as ActorRef })))));
      const before = await threadOf(ticketId);

      expect(expectOk(await run())).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'answered_in_tasuke' });
      expect(await threadOf(ticketId)).toEqual(before);
      expect(source.asked).toEqual([]);
    });

    it.each([
      ['CLOSED', { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 3 }],
      ['discarded', { type: 'DISCARDED', reason: 'SPAM', discardedAt: NOW, previous: { statusId: WAITING, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 3 } }],
    ])('leaves a %s ticket as it is (ADR-0035)', async (_, state) => {
      const ticketId = await importedBefore();
      await moveTo(ticketId, state as TicketState);
      const before = await threadOf(ticketId);
      expect(expectOk(await run())).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'not_modifiable' });
      expect(await threadOf(ticketId)).toEqual(before);
      expect(source.asked).toEqual([]);
    });

    it('checks again inside the transaction that writes: a note written meanwhile leaves the ticket alone, and the bytes stored are deleted', async () => {
      const ticketId = await importedBefore();
      const before = await threadOf(ticketId);
      const contexts = new DefaultDomainContextFactory(clock, ids);
      const note = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Meanwhile' }, contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA } as ActorRef })));
      const real = unitOfWork.run.bind(unitOfWork);
      vi.spyOn(unitOfWork, 'run').mockImplementationOnce(async (work) => {
        expectOk(await messages.save(note)); // an agent answers while the images download
        return real(work);
      });

      expect(expectOk(await run())).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'answered_in_tasuke' });
      expect((await threadOf(ticketId)).filter((message) => message.externalId !== undefined)).toEqual(before);
      expect(store.deleted).toHaveLength(1);
      expect(attachments.snapshots()).toHaveLength(1);
    });

    it('says a ticket no import brought is not imported, writing nothing', async () => {
      expect(expectOk(await run())).toEqual({ outcome: 'skipped', reason: 'not_imported' });
    });

    it('is run by the import command only', async () => {
      await importedBefore();
      expectErr(await run(NOW_IN_ZENDESK, { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA } as ActorRef), OpenTicketNotAllowedError);
      expect(source.asked).toEqual([]);
    });
  });

  it('deletes the bytes it stored when the transaction fails, and hands the stale write back', async () => {
    const ticketId = await importedBefore();
    const before = await threadOf(ticketId);
    vi.spyOn(messages, 'save').mockImplementationOnce(() => Promise.resolve(Err(new ConcurrencyError('Message', 'x'))));

    expectErr(await run(), ConcurrencyError);
    expect(store.deleted).toHaveLength(1);
    expect(store.has(store.deleted[0] as { tenantId: typeof TEST_TENANT_ID; attachmentId: string })).toBe(false);
    expect(attachments.snapshots()).toHaveLength(1);
    expect(await threadOf(ticketId)).toEqual(before);
  });

  describe('the dry run (§1)', () => {
    it('says what would change, downloading nothing and writing nothing', async () => {
      const ticketId = await importedBefore();
      const before = await threadOf(ticketId);

      expect(expectOk(await resync.preview({ actor: importer, record: NOW_IN_ZENDESK }))).toEqual({ outcome: 'would_resync', ticketId, number: 'IBU-1', messages: 2, images: 1, commentsNotFound: [], attachmentsSkipped: [] });
      expect(source.asked).toEqual([]);
      expect(await threadOf(ticketId)).toEqual(before);
      expect(attachments.snapshots()).toHaveLength(1);
    });

    // §3: the limits of a message are those of the real pass, the files the message has counting, on the sizes Zendesk declares (nothing is downloaded).
    it.each([
      ['the count of files of a message, with the ones it has', [file('71'), file('72'), file('73')], inlineImage('88'), 'too_many'],
      ['the size of a file, as Zendesk declares it', [], { ...inlineImage('88'), size: LIMITS.maxFileBytes + 1 }, 'too_large'],
      ['the total of a message, with the bytes of the files it has', [file('71', { size: BIG_PNG.length }), file('72', { size: BIG_PNG.length })], inlineImage('88'), 'too_large'],
    ] as const)('gives the answer of the real pass for an inline image over %s: reported as skipped, and the ticket unchanged', async (_, carried, image, reason) => {
      const ticketId = await importedBefore(record([comment('1', { body: 'Look', attachments: [...carried] })]));
      const now = record([comment('1', { body: 'Look', layout: [TEXT('Look'), IMAGE('88', 'x')], attachments: [...carried, image] })]);
      const expected = { outcome: 'unchanged', ticketId, number: 'IBU-1', messages: 0, images: 0, commentsNotFound: [], attachmentsSkipped: [{ commentSourceId: '1', fileName: 'image001.png', reason }] };

      expect(expectOk(await resync.preview({ actor: importer, record: now }))).toEqual(expected);
      expect(source.asked).toEqual([]);
      expect(expectOk(await run(now))).toEqual(expected);
    });

    it('gives the answer of the real pass for a ticket it would leave alone or that is up to date', async () => {
      const ticketId = await importedBefore();
      await moveTo(ticketId, { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 3 });
      expect(expectOk(await resync.preview({ actor: importer, record: NOW_IN_ZENDESK }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'not_modifiable' });
    });

    it('says a ticket already re-synced is unchanged', async () => {
      const ticketId = await importedBefore();
      expectOk(await run());
      expect(expectOk(await resync.preview({ actor: importer, record: NOW_IN_ZENDESK }))).toEqual({ outcome: 'unchanged', ticketId, number: 'IBU-1', messages: 0, images: 0, commentsNotFound: [], attachmentsSkipped: [] });
    });
  });

  describe('whether a ticket is pending, before asking Zendesk', () => {
    it('is pending while an imported message has an earlier version, and up to date after', async () => {
      const ticketId = await importedBefore();
      expect(expectOk(await resync.pending({ actor: importer, ticketId }))).toBe('pending');
      expectOk(await run());
      expect(expectOk(await resync.pending({ actor: importer, ticketId }))).toBe('up_to_date');
    });

    it('is answered or not modifiable as the re-sync would say, and not imported for an id of no imported ticket', async () => {
      const ticketId = await importedBefore();
      await moveTo(ticketId, { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 3 });
      expect(expectOk(await resync.pending({ actor: importer, ticketId }))).toBe('not_modifiable');
      expect(expectOk(await resync.pending({ actor: importer, ticketId: '00000000-0000-7000-8000-00000000dead' }))).toBe('not_imported');
      expect(expectOk(await resync.pending({ actor: importer, ticketId: 'not-an-id' }))).toBe('not_imported');
    });
  });
});
