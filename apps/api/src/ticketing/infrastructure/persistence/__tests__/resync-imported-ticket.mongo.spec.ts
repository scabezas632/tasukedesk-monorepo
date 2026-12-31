import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeImportAgentDirectory, FakeImportMailboxDirectory, FakeOpenEscalationsReader, FakeProductIntakeDirectory, FakeProductTeamDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketNumberSequence } from '../../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { AttachmentLimits, ScanStatus } from '../../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { MongoEmailConversationRepository } from '../mongo-email-conversation.repository.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ImportHistoricalTicket } from '../../../application/import-historical-ticket.js';
import { ImportAttachmentUnavailableError } from '../../../application/ports/import-attachment.source.js';
import type { ImportedAttachmentRef, ImportedCommentRecord, ImportedTicketRecord } from '../../../application/ports/ticket-import.source.js';
import { ResyncImportedTicket } from '../../../application/resync-imported-ticket.js';
import { IMPORTED_UPLOADER } from '../../../application/import-files.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const CREATED = new Date('2025-03-01T10:00:00.000Z');
const at = (minutes: number): Date => new Date(CREATED.getTime() + minutes * 60_000);
const importer: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };

const comment = (sourceId: string, override: Partial<ImportedCommentRecord> = {}): ImportedCommentRecord => ({
  sourceId,
  public: true,
  author: { kind: 'END_USER', email: 'jane@acme.example.com', name: 'Jane Doe' },
  body: `Comment ${sourceId}`,
  createdAt: at(Number(sourceId)),
  notificationMessageIds: [],
  attachments: [],
  ...override,
});

const record = (sourceId: string, comments: ImportedCommentRecord[]): ImportedTicketRecord => ({
  system: 'ZENDESK',
  sourceId,
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  statusCategory: StatusCategory.OPEN,
  subject: 'Wrong invoice',
  priority: 'NORMAL',
  mailboxAddress: 'support@acme.example.com',
  requester: { email: 'jane@acme.example.com', name: 'Jane Doe' },
  createdAt: CREATED,
  statusChangedAt: at(30),
  comments,
  sideConversationCount: 0,
});

/** Two comments as an import before ADR-0105 brought them: their blanks as Zendesk had them, without the screenshot pasted in the first one. */
const OLD = [comment('1', { body: 'Me sale esto:   \n\n\n\nGracias' }), comment('2', { body: 'Billing   bug' })];

/** The same comments as Zendesk hands them over now: both normalized, and the screenshot in place in the first one. */
const NOW = [
  comment('1', {
    body: 'Me sale esto:\n\nGracias',
    layout: [{ kind: 'TEXT', text: 'Me sale esto:\n\n' }, { kind: 'IMAGE', sourceId: '88', alt: 'Captura' }, { kind: 'TEXT', text: '\n\nGracias' }],
    attachments: [{ sourceId: '88', fileName: 'image001.png', contentType: 'image/png', size: PNG.length, inline: true }],
  }),
  comment('2', { body: 'Billing bug' }),
];

// ADR-0106 §3: a re-sync writes every message of a ticket in ONE transaction. On the real store, a failure of the second message's write, after the first was
// written, must leave the first as it was (body, format, no importer version) and delete the bytes of its image: never a ticket half re-synced.
describe('ResyncImportedTicket on the Mongo store (ADR-0106 §3)', () => {
  let db: TestDatabase;
  let messages: Model<MessageDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let messageRepository: MongoMessageRepository;
  let attachments: MongoAttachmentRepository;
  let imports: ImportHistoricalTicket;
  let resync: ResyncImportedTicket;
  const store = new InMemoryAttachmentStore();
  /** What happens while the source hands over an image: before the transaction that writes, as a concurrent run would. */
  let whileDownloading: () => Promise<void> = () => Promise.resolve();
  /** The files the source hands over (the screenshot, unless a test says otherwise), and the ones it was asked for. */
  let available: ReadonlySet<string> = new Set(['88']);
  const asked: string[] = [];

  beforeAll(async () => {
    db = await openTestDatabase();
    const tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    const conversationDocs = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init(), conversationDocs.init(), attachmentDocs.init()]);
    attachments = new MongoAttachmentRepository(scoped(attachmentDocs));
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    const runner = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(runner, outbox, new OutboxMapper(schemas));
    messageRepository = new MongoMessageRepository(scoped(messages), writer);
    const ticketRepository = new MongoTicketRepository(scoped(tickets), writer);
    const ids = new FakeIdGenerator();
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: HELP_DESK, statusId: NEW_STATUS, workflowVersion: 1 });
    const productTeams = new FakeProductTeamDirectory();
    productTeams.add(PRODUCT, HELP_DESK);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, OPEN_STATUS, StatusCategory.OPEN);
    const mailboxes = new FakeImportMailboxDirectory();
    mailboxes.connect(PRODUCT, 'support@acme.example.com');
    const files = { attachments, store, scanner: { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) }, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, scheduler: new InMemoryScheduler(ids) };
    const source = {
      open: async (ref: ImportedAttachmentRef) => {
        asked.push(ref.sourceId);
        await whileDownloading();
        return available.has(ref.sourceId) ? Ok(PNG) : Err(new ImportAttachmentUnavailableError());
      },
    };
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-09T12:00:00.000Z')), ids);
    imports = new ImportHistoricalTicket(ticketRepository, messageRepository, new InMemoryTicketNumberSequence(), intake, productTeams, new FakeTeamDirectory(), statuses, new FakeContactDirectory(ids), new FakeImportAgentDirectory(), mailboxes, new MongoEmailConversationRepository(scoped(conversationDocs)), files, source, new FakeOpenEscalationsReader(), runner, contexts, new FakeAppLogger(), { hasImport: () => Promise.resolve(false) });
    resync = new ResyncImportedTicket({ tickets: ticketRepository, messages: messageRepository, files, attachmentSource: source, unitOfWork: runner, contexts });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await db.close();
  });

  /** Imports `OLD` as ticket `sourceId`, then takes the importer version off its messages, as they were stored before ADR-0106. Answers their ids. */
  const importedBefore = async (sourceId: string): Promise<{ ticketId: string; first: string; second: string }> => {
    const outcome = expectOk(await imports.execute({ actor: importer, record: record(sourceId, OLD) }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);
    await messages.collection.updateMany({ ticketId: new mongo.UUID(outcome.ticketId) },{ $unset: { importVersion: '' } });
    const [first, second] = (await messageRepository.findByTicket(outcome.ticketId)).map((message) => message.id);
    return { ticketId: outcome.ticketId, first: first as string, second: second as string };
  };
  const rawImportVersionOf = async (messageId: string): Promise<unknown> => ((await messages.collection.findOne({ _id: new mongo.UUID(messageId) } as never)) as unknown as { importVersion?: unknown }).importVersion;

  it.each([
    [
      'the store refuses the second message as a stale write',
      '501',
      () => {
        const real = messageRepository.save.bind(messageRepository);
        let calls = 0;
        vi.spyOn(messageRepository, 'save').mockImplementation(async (message) => ((calls += 1) === 2 ? Err(new ConcurrencyError('Message', message.id)) : real(message)));
      },
    ],
    [
      'another run took the second message while the image downloaded',
      '502',
      (second: string) => {
        whileDownloading = async () => void (await messages.collection.updateOne({ _id: new mongo.UUID(second) } as never, { $set: { importVersion: 2 } }));
      },
    ],
  ] as const)('rolls back the first message and deletes the bytes of its image when %s', async (_, zendeskId, failSecond) => {
    const { ticketId, first, second } = await importedBefore(zendeskId);
    const before = (await messageRepository.findById(first)).unwrap().toSnapshot();
    const deletedBefore = store.deleted.length;
    failSecond(second);

    expectErr(await resync.execute({ actor: importer, record: record(zendeskId, NOW), correlationId: 'resync-rollback' }), ConcurrencyError);
    vi.restoreAllMocks();
    whileDownloading = () => Promise.resolve();

    const after = (await messageRepository.findById(first)).unwrap();
    expect(after.toSnapshot()).toEqual(before);
    expect(after.toSnapshot()).toMatchObject({ body: 'Me sale esto:   \n\n\n\nGracias', bodyFormat: 'PLAIN', attachmentIds: [] });
    expect(await rawImportVersionOf(first)).toBeUndefined();
    const deleted = store.deleted.slice(deletedBefore);
    expect(deleted).toHaveLength(1); // the screenshot, stored before the transaction
    expect(store.has(deleted[0] as (typeof deleted)[number])).toBe(false);
    expect(await attachments.findByMessages([first])).toEqual([]);
    expect((await messageRepository.findByTicket(ticketId)).map((message) => message.toSnapshot().body)).toEqual(['Me sale esto:   \n\n\n\nGracias', 'Billing   bug']);
  });

  // ADR-0109 §1-§2: on the real store, the row of a file a files run brings back keeps its id in Zendesk, so a later run finds nothing missing.
  it('brings back once a file an import lost: its row keeps its Zendesk id, and a second run downloads nothing', async () => {
    available = new Set(); // every download failed, as Zendesk's 406 made them fail until 0.8.2
    const outcome = expectOk(await imports.execute({ actor: importer, record: record('601', NOW) }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);
    const [first] = await messageRepository.findByTicket(outcome.ticketId);
    expect(first?.attachmentIds).toEqual([]);
    available = new Set(['88']);
    asked.length = 0;

    expect(expectOk(await resync.execute({ actor: importer, record: record('601', NOW), files: true }))).toMatchObject({ outcome: 'resynced', messages: 1, images: 1, files: { added: [{ commentSourceId: '1', fileName: 'image001.png', inline: true }], untracked: [] } });
    expect(asked).toEqual(['88']);
    const rewritten = (await messageRepository.findById(first?.id as string)).unwrap();
    const [image] = rewritten.attachmentIds;
    expect(rewritten.bodyFormat).toBe('MARKDOWN');
    expect(await attachmentDocs.collection.findOne({ _id: new mongo.UUID(image as string) } as never)).toMatchObject({ state: 'LINKED', externalId: 'zendesk:88' });

    asked.length = 0;
    expect(expectOk(await resync.execute({ actor: importer, record: record('601', NOW), files: true }))).toMatchObject({ outcome: 'unchanged', messages: 0, images: 0, files: { added: [], untracked: [] } });
    expect(asked).toEqual([]);
    expect(await attachments.findByMessages([first?.id as string])).toHaveLength(1);
  });
  // ADR-0109 §1: a files run stores the file of a comment whose Zendesk author is nobody here, its uploader the fixed `IMPORTED_UPLOADER` (the nil UUID it
  // replaced failed the schema's UUID check and rolled the whole ticket back).
  it('brings back the file of a comment whose author is IMPORTED, with the imported uploader', async () => {
    const byFormerAgent = NOW.map((each) => (each.sourceId === '1' ? { ...each, author: { kind: 'AGENT' as const, email: 'former@acme.example.com', name: 'Former Agent' } } : each));
    available = new Set();
    const outcome = expectOk(await imports.execute({ actor: importer, record: record('701', byFormerAgent) }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);
    const [first] = await messageRepository.findByTicket(outcome.ticketId);
    expect(first?.toSnapshot()).toMatchObject({ author: { type: 'IMPORTED' }, attachmentIds: [] });
    available = new Set(['88']);

    expect(expectOk(await resync.execute({ actor: importer, record: record('701', byFormerAgent), files: true }))).toMatchObject({ outcome: 'resynced', files: { added: [{ commentSourceId: '1', fileName: 'image001.png', inline: true }] } });
    expect((await attachments.findByMessages([first?.id as string])).map((file) => file.toSnapshot())).toEqual([expect.objectContaining({ state: 'LINKED', externalId: 'zendesk:88', uploadedBy: IMPORTED_UPLOADER })]);
  });
});
