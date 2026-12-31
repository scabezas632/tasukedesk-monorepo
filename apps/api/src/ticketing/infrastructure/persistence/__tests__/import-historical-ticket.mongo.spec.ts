import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeImportAgentDirectory, FakeImportMailboxDirectory, FakeOpenEscalationsReader, FakeProductIntakeDirectory, FakeProductTeamDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketNumberSequence } from '../../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { AttachmentLimits, ScanStatus } from '../../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { EmailConversationSchema } from '../email-conversation.schema.js';
import type { EmailConversationDoc } from '../email-conversation.schema.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoEmailConversationRepository } from '../mongo-email-conversation.repository.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ImportHistoricalTicket, IMPORTED_UPLOADER } from '../../../application/import-historical-ticket.js';
import { ImportAttachmentUnavailableError } from '../../../application/ports/import-attachment.source.js';
import type { ImportedCommentRecord, ImportedTicketRecord } from '../../../application/ports/ticket-import.source.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c6';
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

const record = (comments: ImportedCommentRecord[], override: Partial<ImportedTicketRecord> = {}): ImportedTicketRecord => ({
  system: 'ZENDESK',
  sourceId: '12345',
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
  ...override,
});

// ADR-0078 §2: a new pass compares the comments by their source id, which only the stored messages can answer; on the real store, an imported thread must read
// back as imported (every message with its `externalId`), or a second pass would take it for one answered in Tasuke and skip it.
describe('ImportHistoricalTicket on the Mongo store (ADR-0078 §2)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;
  let useCase: ImportHistoricalTicket;
  let messageRepository: MongoMessageRepository;
  let conversations: MongoEmailConversationRepository;
  let attachments: MongoAttachmentRepository;
  let ticketRepository: MongoTicketRepository;
  const clock = new FakeClock(new Date('2026-10-22T12:00:00.000Z'));

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    const outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    const conversationDocs = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    const attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init(), conversationDocs.init(), attachmentDocs.init()]);
    attachments = new MongoAttachmentRepository(scoped(attachmentDocs));
    conversations = new MongoEmailConversationRepository(scoped(conversationDocs));
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    const runner = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(runner, outbox, new OutboxMapper(schemas));
    messageRepository = new MongoMessageRepository(scoped(messages), writer);
    const ids = new FakeIdGenerator();
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: HELP_DESK, statusId: NEW_STATUS, workflowVersion: 1 });
    const productTeams = new FakeProductTeamDirectory();
    productTeams.add(PRODUCT, HELP_DESK);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, OPEN_STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED_STATUS, StatusCategory.SOLVED);
    const mailboxes = new FakeImportMailboxDirectory();
    mailboxes.connect(PRODUCT, 'support@acme.example.com');
    ticketRepository = new MongoTicketRepository(scoped(tickets), writer);
    useCase = new ImportHistoricalTicket(
      ticketRepository,
      messageRepository,
      new InMemoryTicketNumberSequence(),
      intake,
      productTeams,
      new FakeTeamDirectory(),
      statuses,
      new FakeContactDirectory(ids),
      new FakeImportAgentDirectory(),
      mailboxes,
      conversations,
      { attachments, store: new InMemoryAttachmentStore(), scanner: { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) }, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, scheduler: new InMemoryScheduler(ids) },
      { open: (ref) => Promise.resolve(ref.sourceId === 'f3' ? Ok(PNG) : Err(new ImportAttachmentUnavailableError())) },
      new FakeOpenEscalationsReader(),
      runner,
      new DefaultDomainContextFactory(clock, ids),
      new FakeAppLogger(),
      { hasImport: () => Promise.resolve(false) },
    );
  });
  afterAll(async () => {
    await db.close();
  });

  it('adds only the new comment on a second pass of the same ticket, and nothing on a third', async () => {
    const twoComments = [comment('1'), comment('2', { author: { kind: 'AGENT', email: 'former@acme.example.com', name: 'Former Agent' }, notificationMessageIds: ['zd-2@acme.zendesk.com'] })];
    const withFile = comment('3', { body: '', attachments: [{ sourceId: 'f3', fileName: 'invoice.png', contentType: 'image/png', size: PNG.length }] });
    const first = expectOk(await useCase.execute({ actor: importer, record: record(twoComments), correlationId: 'pass-1' }));
    expect(first).toMatchObject({ outcome: 'imported', comments: 2 });
    if (first.outcome !== 'imported') return;

    const second = expectOk(await useCase.execute({ actor: importer, record: record([...twoComments, withFile]), correlationId: 'pass-2' }));
    expect(second).toEqual({ outcome: 'updated', ticketId: first.ticketId, number: first.number, comments: 1, attachmentsSkipped: [] });
    const thread = await messageRepository.findByTicket(first.ticketId);
    // ADR-0049: the file's row is written in the transaction of its message, linked at once.
    expect((await attachments.findByMessages([thread[2]?.id as string])).map((file) => file.toSnapshot())).toEqual([expect.objectContaining({ state: 'LINKED', filename: 'invoice.png', type: 'png' })]);
    expect(thread[2]?.attachmentIds).toHaveLength(1);
    expect(thread.map((message) => message.externalId)).toEqual(['zendesk:1', 'zendesk:2', 'zendesk:3']);
    expect(thread[1]?.toSnapshot()).toMatchObject({ author: { type: 'IMPORTED', displayName: 'Former Agent' }, knownMessageIds: ['zd-2@acme.zendesk.com'] });
    expect((await tickets.findOne({ externalId: 'zendesk:12345' }).lean())?.importedFrom).toBe('ZENDESK');
    // ADR-0078 §6-§7: answerable by e-mail, and an answer to the notification of comment 2 finds its message on the real store.
    expect((await conversations.findByTicket(first.ticketId)).unwrap().toSnapshot()).toMatchObject({ participants: [], threads: [] });
    expect((await messageRepository.findByEmailMessageId(['unknown@x', 'zd-2@acme.zendesk.com'])).unwrap().id).toBe(thread[1]?.id);

    expect(expectOk(await useCase.execute({ actor: importer, record: record([...twoComments, withFile]), correlationId: 'pass-3' }))).toMatchObject({ outcome: 'skipped', reason: 'unchanged' });
    expect(await messageRepository.findByTicket(first.ticketId)).toHaveLength(3);
  });

  // ADR-0078 §8: a file of a comment whose Zendesk author is nobody here is stored on the real store, its uploader the fixed `IMPORTED_UPLOADER`, which the
  // schema's UUID check accepts (the nil UUID it replaced failed it, and rolled the whole ticket back).
  it('stores the file of a comment whose author is IMPORTED, with the imported uploader', async () => {
    const byFormerAgent = comment('1', { author: { kind: 'AGENT', email: 'former@acme.example.com', name: 'Former Agent' }, attachments: [{ sourceId: 'f3', fileName: 'invoice.png', contentType: 'image/png', size: PNG.length }] });
    const outcome = expectOk(await useCase.execute({ actor: importer, record: record([byFormerAgent], { sourceId: '24680' }), correlationId: 'pass-imported-author' }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);

    const [message] = await messageRepository.findByTicket(outcome.ticketId);
    expect(message?.toSnapshot()).toMatchObject({ author: { type: 'IMPORTED', displayName: 'Former Agent' } });
    expect((await attachments.findByMessages([message?.id as string])).map((file) => file.toSnapshot())).toEqual([expect.objectContaining({ state: 'LINKED', filename: 'invoice.png', uploadedBy: IMPORTED_UPLOADER })]);
  });

  // ADR-0105 §4, ADR-0087 §9: an imported comment that shows its image in place reads back from the real store as the MARKDOWN it was written as.
  it('reads back an imported comment that shows its inline image in place as MARKDOWN, referencing the file it carries', async () => {
    const placed = comment('1', {
      body: 'Me sale *esto*:\n\nGracias',
      layout: [{ kind: 'TEXT', text: 'Me sale *esto*:\n\n' }, { kind: 'IMAGE', sourceId: 'f3', alt: 'Captura' }, { kind: 'TEXT', text: '\n\nGracias' }],
      attachments: [{ sourceId: 'f3', fileName: 'image001.png', contentType: 'image/png', size: PNG.length }],
    });
    const outcome = expectOk(await useCase.execute({ actor: importer, record: record([placed], { sourceId: '67890' }), correlationId: 'pass-markdown' }));
    if (outcome.outcome !== 'imported') throw new Error(`not imported: ${outcome.outcome}`);

    const [message] = await messageRepository.findByTicket(outcome.ticketId);
    const image = message?.attachmentIds[0] as string;
    expect(message?.toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body: `Me sale \\*esto\\*:\n\n![Captura](attachment:${image})\n\nGracias`, externalId: 'zendesk:1' });
    expect(message?.inlineReferences()).toEqual({ images: [image], files: [] });
    expect(message?.searchText()).toBe('Me sale *esto*:\n\nCaptura\n\nGracias');
  });

  // ADR-0078 §8: the retention start a later pass sets reads back from the real store as the moment of that pass, and an open ticket keeps none.
  it('stores the moment of the pass that solves an imported open ticket as its retention start, and none while a pass keeps it open', async () => {
    const comments = [comment('1')];
    const first = expectOk(await useCase.execute({ actor: importer, record: record(comments, { sourceId: '777' }), correlationId: 'retention-1' }));
    if (first.outcome !== 'imported') throw new Error('not imported');
    const retentionOf = async () => (await ticketRepository.findById(first.ticketId)).unwrap().toSnapshot().retentionStartsAt;
    clock.advance({ minutes: 30 });
    expect(expectOk(await useCase.execute({ actor: importer, record: record(comments, { sourceId: '777', priority: 'HIGH', statusChangedAt: at(40) }), correlationId: 'retention-2' }))).toMatchObject({ outcome: 'updated' });
    expect(await retentionOf()).toBeNull();
    clock.advance({ minutes: 30 });
    const solvedAt = clock.now();
    expect(expectOk(await useCase.execute({ actor: importer, record: record(comments, { sourceId: '777', statusCategory: StatusCategory.SOLVED, statusChangedAt: at(60) }), correlationId: 'retention-3' }))).toMatchObject({ outcome: 'updated' });
    expect(await retentionOf()).toEqual(solvedAt);
  });
});
