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
import { XLS_SHEETS, xlsOf } from '../../../../test/support/files.js';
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
import { AttachmentType, DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { InvalidTicketDataError, OpenTicketNotAllowedError, RequesterConflictError } from '../../domain/ticketing.errors.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import { SCAN_HELD_ATTACHMENTS_TASK } from '../scan-held-attachments.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { ImportHistoricalTicket, IMPORTED_UPLOADER } from '../import-historical-ticket.js';
import { ImportAttachmentUnavailableError } from '../ports/import-attachment.source.js';
import type { ImportAttachmentSource } from '../ports/import-attachment.source.js';
import type { ImportedAttachmentRef, ImportedCommentRecord, ImportedTicketRecord } from '../ports/ticket-import.source.js';
import { NO_TEXT } from '../receive-email.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const WAITING_LATER = '00000000-0000-7000-8000-0000000000c4';
const ARCHIVED_WAITING = '00000000-0000-7000-8000-0000000000c5';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GONE = '00000000-0000-7000-8000-0000000000e2';
const OUTSIDER = '00000000-0000-7000-8000-0000000000e3';

const SECRET_EMAIL = 'jane.doe@acme.example.com';
const SECRET_NAME = 'Jane Doe';
const SECRET_BODY = 'My card 4111 1111 1111 1111 was charged twice';
const SECRET_SUBJECT = 'Double charge on my card';
const SUPPORT = 'support@acme.example.com';

const CREATED = new Date('2025-03-01T10:00:00.000Z');
const NOW = new Date('2026-10-22T12:00:00.000Z');
const at = (minutes: number): Date => new Date(CREATED.getTime() + minutes * 60_000);

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const EXE = Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]);
const LIMITS: AttachmentLimitsConfig = { maxFileBytes: 64, maxInboundMessageBytes: 100, maxOutboundMessageBytes: 64, maxFilesPerMessage: 3, maxFieldFiles: 3, maxFieldBytes: 100 };
const SECRET_FILE = 'card-statement-jane.png';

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

const file = (sourceId: string, override: Partial<ImportedAttachmentRef> = {}): ImportedAttachmentRef => ({ sourceId, fileName: SECRET_FILE, contentType: 'image/png', size: PNG.length, ...override });

const importer: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };

const comment = (sourceId: string, override: Partial<ImportedCommentRecord> = {}): ImportedCommentRecord => ({
  sourceId,
  public: true,
  author: { kind: 'END_USER', email: SECRET_EMAIL, name: SECRET_NAME },
  body: SECRET_BODY,
  createdAt: at(Number(sourceId)),
  notificationMessageIds: [],
  attachments: [],
  ...override,
});

const record = (override: Partial<ImportedTicketRecord> = {}): ImportedTicketRecord => ({
  system: 'ZENDESK',
  sourceId: '12345',
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  statusCategory: StatusCategory.WAITING_CUSTOMER,
  subject: SECRET_SUBJECT,
  priority: 'HIGH',
  mailboxAddress: SUPPORT,
  requester: { email: SECRET_EMAIL, name: SECRET_NAME },
  createdAt: CREATED,
  statusChangedAt: at(30),
  comments: [
    comment('1'),
    comment('2', { author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' }, notificationMessageIds: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'] }),
    comment('3', { public: false, author: { kind: 'AGENT', email: 'former@acme.example.com', name: 'Former Agent' } }),
    comment('4', { author: { kind: 'END_USER', email: 'boss@acme.example.com', name: 'The Boss' } }),
  ],
  sideConversationCount: 0,
  ...override,
});

describe('ImportHistoricalTicket (ADR-0078 §2-§6)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let numbers: InMemoryTicketNumberSequence;
  let intake: FakeProductIntakeDirectory;
  let productTeams: FakeProductTeamDirectory;
  let teams: FakeTeamDirectory;
  let statuses: FakeStatusDirectory;
  let contacts: FakeContactDirectory;
  let agents: FakeImportAgentDirectory;
  let mailboxes: FakeImportMailboxDirectory;
  let conversations: InMemoryEmailConversationRepository;
  let logger: FakeAppLogger;
  let clock: FakeClock;
  let store: InMemoryAttachmentStore;
  let attachments: InMemoryAttachmentRepository;
  let scheduler: InMemoryScheduler;
  let source: FakeImportAttachmentSource;
  let limits: AttachmentLimitsConfig;
  let scanner: { scan: (content: Uint8Array, attachmentId: string) => Promise<ScanStatus> };
  let unitOfWork: InMemoryUnitOfWork;
  let escalations: FakeOpenEscalationsReader;
  let useCase: ImportHistoricalTicket;
  const ids = new FakeIdGenerator();

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    numbers = new InMemoryTicketNumberSequence();
    intake = new FakeProductIntakeDirectory();
    productTeams = new FakeProductTeamDirectory();
    teams = new FakeTeamDirectory();
    statuses = new FakeStatusDirectory();
    contacts = new FakeContactDirectory(ids);
    agents = new FakeImportAgentDirectory();
    mailboxes = new FakeImportMailboxDirectory();
    mailboxes.connect(PRODUCT, SUPPORT);
    mailboxes.connect(OTHER_PRODUCT, 'billing@acme.example.com');
    mailboxes.connect(PRODUCT, 'paused@acme.example.com', false);
    conversations = new InMemoryEmailConversationRepository();
    logger = new FakeAppLogger();
    clock = new FakeClock(NOW);
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: HELP_DESK, statusId: NEW_STATUS, workflowVersion: 3 });
    productTeams.add(PRODUCT, HELP_DESK);
    productTeams.add(PRODUCT, BILLING);
    productTeams.add(OTHER_PRODUCT, HELP_DESK);
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, ARCHIVED_WAITING, StatusCategory.WAITING_CUSTOMER);
    statuses.archive(PRODUCT, ARCHIVED_WAITING);
    statuses.set(PRODUCT, OPEN_STATUS, StatusCategory.OPEN);
    statuses.set(PRODUCT, WAITING, StatusCategory.WAITING_CUSTOMER);
    statuses.set(PRODUCT, WAITING_LATER, StatusCategory.WAITING_CUSTOMER);
    statuses.set(PRODUCT, SOLVED_STATUS, StatusCategory.SOLVED);
    agents.add('ada@acme.example.com', ADA);
    agents.add('former@acme.example.com', GONE, false);
    agents.add('outsider@acme.example.com', OUTSIDER);
    teams.add(HELP_DESK, ADA);
    teams.add(HELP_DESK, GONE);
    store = new InMemoryAttachmentStore();
    attachments = new InMemoryAttachmentRepository();
    scheduler = new InMemoryScheduler(ids);
    source = new FakeImportAttachmentSource();
    limits = { ...LIMITS };
    scanner = { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) };
    unitOfWork = new InMemoryUnitOfWork();
    escalations = new FakeOpenEscalationsReader();
    const files = { attachments, store, scanner: { scan: (content: Uint8Array, attachmentId: string) => scanner.scan(content, attachmentId) }, limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.XLS], scheduler };
    useCase = new ImportHistoricalTicket(tickets, messages, numbers, intake, productTeams, teams, statuses, contacts, agents, mailboxes, conversations, files, source, escalations, unitOfWork, new DefaultDomainContextFactory(clock, ids), logger, { hasImport: (externalId) => Promise.resolve(erasedImports.has(externalId)) });
    erasedImports.clear();
  });
  const erasedImports = new Set<string>();

  const run = (override: Partial<ImportedTicketRecord> = {}, actor: ActorRef = importer) => useCase.execute({ actor, record: record(override), correlationId: 'import-run-1' });
  const ticketOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const threadOf = async (ticketId: string) => (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot());
  const contactOf = async (email: string) => expectOk(await contacts.resolve({ actor: importer, requester: { email } })).contactId;

  describe('a ticket imported for the first time', () => {
    it('creates it with a new number, its history, the default status of its category on the pinned workflow and the requester as its contact', async () => {
      const outcome = expectOk(await run());
      expect(outcome).toEqual({ outcome: 'imported', ticketId: expect.any(String), number: 'IBU-1', comments: 4, attachmentsSkipped: [] });
      if (outcome.outcome !== 'imported') return;
      expect(await ticketOf(outcome.ticketId)).toMatchObject({
        number: 'IBU-1',
        productId: PRODUCT,
        ownerTeamId: HELP_DESK,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: WAITING, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 3 },
        priority: 'HIGH',
        subject: SECRET_SUBJECT,
        source: 'EMAIL',
        importedFrom: 'ZENDESK',
        externalId: 'zendesk:12345',
        contactId: await contactOf(SECRET_EMAIL),
        contact: { email: SECRET_EMAIL, displayName: SECRET_NAME },
        createdAt: CREATED,
        statusChangedAt: at(30),
        lastMessageAt: at(4),
        messageCount: 4,
        firstResponseAt: null,
        sla: null,
      });
      expect(contacts.resolveCalls[0]).toMatchObject({ actor: importer, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME } });
    });

    // ADR-0078 §6, ADR-0048 §8: answerable by e-mail from the product's mailbox the mapping chose; no thread there yet, so the first reply starts one.
    it('starts the ticket\'s e-mail conversation, without participants in copy nor a thread, once the mapped mailbox is a connected one of the product', async () => {
      const outcome = expectOk(await run({ mailboxAddress: ' Support@ACME.example.com ' }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect(mailboxes.asked).toEqual([{ productId: PRODUCT, address: 'Support@ACME.example.com' }]);
      expect((await conversations.findByTicket(outcome.ticketId)).unwrap().toSnapshot()).toEqual({ id: outcome.ticketId, version: 1, participants: [], awaitingFirstReply: [], senderAuthenticated: true, threads: [] });
    });

    it('imports the comments in order with their dates, visibility, authors, source ids and notification Message-IDs', async () => {
      const outcome = expectOk(await run());
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      const jane = await contactOf(SECRET_EMAIL);
      const boss = await contactOf('boss@acme.example.com');
      expect((await threadOf(outcome.ticketId)).map(({ visibility, author, createdAt, externalId, knownMessageIds, reply }) => ({ visibility, author, createdAt, externalId, knownMessageIds, reply }))).toEqual([
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: jane }, createdAt: at(1), externalId: 'zendesk:1', knownMessageIds: undefined, reply: null },
        { visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, createdAt: at(2), externalId: 'zendesk:2', knownMessageIds: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'], reply: null },
        { visibility: 'INTERNAL', author: { type: 'AGENT', id: GONE }, createdAt: at(3), externalId: 'zendesk:3', knownMessageIds: undefined, reply: null }, // a deactivated agent is still the author
        { visibility: 'PUBLIC', author: { type: 'CONTACT', id: boss }, createdAt: at(4), externalId: 'zendesk:4', knownMessageIds: undefined, reply: null },
      ]);
    });

    it('writes an agent that matched nobody here as an IMPORTED author with the name only', async () => {
      const outcome = expectOk(await run({ comments: [comment('1'), comment('2', { author: { kind: 'AGENT', email: 'stranger@zendesk.example.com', name: 'Zed Agent' } }), comment('3', { author: { kind: 'AGENT', name: 'No Address' } })] }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await threadOf(outcome.ticketId)).map((message) => message.author).slice(1)).toEqual([
        { type: 'IMPORTED', displayName: 'Zed Agent' },
        { type: 'IMPORTED', displayName: 'No Address' },
      ]);
    });

    it('records only ticketing.ticket-imported, as the importer: no ticket-opened, no message event, so no acknowledgement, SLA, Slack or notice runs', async () => {
      expectOk(await run());
      expect(tickets.outbox.map((event) => [event.type, event.actor, event.correlationId])).toEqual([['ticketing.ticket-imported', { type: 'SYSTEM', id: 'import' }, 'import-run-1']]);
      expect(messages.outbox).toEqual([]);
    });

    it('takes the next number of the product in the order it is asked (the command imports oldest first)', async () => {
      expectOk(await run());
      expect(expectOk(await run({ sourceId: '12346' }))).toMatchObject({ outcome: 'imported', number: 'IBU-2' });
    });

    it('starts a NEW ticket in the default NEW status of the product', async () => {
      const outcome = expectOk(await run({ statusCategory: StatusCategory.NEW }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await ticketOf(outcome.ticketId)).state).toMatchObject({ statusId: NEW_STATUS, statusCategory: 'NEW' });
    });

    it.each([
      ['an active status of the product in that category', WAITING_LATER, WAITING_LATER],
      ['a status of another category: the category wins (golden rule 5)', OPEN_STATUS, WAITING],
      ['an archived status', ARCHIVED_WAITING, WAITING],
      ['a status that is not the product\'s', '00000000-0000-7000-8000-0000000000cf', WAITING],
      ['a value that is not an id', 'pending', WAITING],
    ])('given the mapped status %s, puts it in %s', async (_, statusId, expected) => {
      const outcome = expectOk(await run({ statusId }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await ticketOf(outcome.ticketId)).state).toMatchObject({ statusId: expected, statusCategory: 'WAITING_CUSTOMER' });
    });

    it.each([
      ['an active agent of the owner team', 'ADA@acme.example.com', ADA],
      ['a deactivated agent', 'former@acme.example.com', null],
      ['an agent outside the owner team', 'outsider@acme.example.com', null],
      ['an address that matches no agent', 'nobody@acme.example.com', null],
    ])('assigns the ticket to %s only when active and in the team (§4)', async (_, assigneeEmail, expected) => {
      const outcome = expectOk(await run({ assigneeEmail }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await ticketOf(outcome.ticketId)).assigneeId).toBe(expected);
    });

    it('logs the Tasuke number and the source id only, never an address, a name, a subject or a body (golden rule 7)', async () => {
      expectOk(await run());
      expect(logger.infos).toEqual([{ event: 'ticket_imported', fields: { number: 'IBU-1', externalId: 'zendesk:12345', comments: 4, files: 0, skippedFiles: 0 } }]);
      const logged = JSON.stringify(logger.lines());
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, SECRET_SUBJECT, 'ada@acme.example.com']) expect(logged).not.toContain(secret);
    });
  });

  // ADR-0025: the help desk owns the ticket; the mapping's groups are optional (parent decision, T6).
  describe('the owner team', () => {
    const withoutTeam = (): ImportedTicketRecord => {
      const copy: { -readonly [K in keyof ImportedTicketRecord]: ImportedTicketRecord[K] } = { ...record() };
      delete copy.ownerTeamId;
      return copy;
    };

    it('gives a ticket the mapping named no team for to the product\'s help desk team', async () => {
      const outcome = expectOk(await useCase.execute({ actor: importer, record: withoutTeam() }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await ticketOf(outcome.ticketId)).ownerTeamId).toBe(HELP_DESK);
      expect(productTeams.asked).toEqual([]); // the product's own help desk needs no question
    });

    it('keeps the team the mapping named when it is a team of the product', async () => {
      const outcome = expectOk(await run({ ownerTeamId: BILLING }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await ticketOf(outcome.ticketId)).ownerTeamId).toBe(BILLING);
    });
  });

  describe('a dry run (preview): the checks that need no writes', () => {
    const preview = (override: Partial<ImportedTicketRecord> = {}, actor: ActorRef = importer) => useCase.preview({ actor, record: record(override) });
    const nothingWritten = () => {
      expect(tickets.outbox).toEqual([]);
      expect(contacts.resolveCalls).toEqual([]);
      expect(source.asked).toEqual([]);
      expect(store.deleted).toEqual([]);
      expect(scheduler.pending()).toEqual([]);
    };

    it('answers that a new ticket would be imported with its comments, writing, resolving and downloading nothing, and spending no number', async () => {
      source.files.set('f1', PNG);
      expect(expectOk(await preview({ comments: [comment('1', { attachments: [file('f1')] }), comment('2')] }))).toEqual({ outcome: 'would_import', comments: 2 });
      nothingWritten();
      expect(expectOk(await run())).toMatchObject({ number: 'IBU-1' });
    });

    it.each([
      ['a requester without an address', { requester: { name: SECRET_NAME } }, { reason: 'requester_without_email' }],
      ['a product that does not take tickets', { productId: OTHER_PRODUCT }, { reason: 'unknown_product' }],
      ['a team that is not the product\'s', { ownerTeamId: '00000000-0000-7000-8000-0000000000b9' }, { reason: 'unknown_team' }],
      ['a mailbox of the product that is not connected', { mailboxAddress: 'paused@acme.example.com' }, { reason: 'unknown_mailbox' }],
      ['a category the product has no status for', { statusCategory: StatusCategory.ON_HOLD }, { reason: 'unmapped_status' }],
      ['a repeated comment id', { comments: [comment('1'), comment('1')] }, { reason: 'invalid_data', field: 'comments' }],
    ] as const)('answers that %s would be rejected, through the same ports', async (_, override, expected) => {
      expect(expectOk(await preview(override as Partial<ImportedTicketRecord>))).toEqual({ outcome: 'rejected', ...expected });
      nothingWritten();
    });

    it('answers how many comments a new pass would add to a ticket imported before, and that one answered here would be left alone', async () => {
      const first = expectOk(await run());
      if (first.outcome !== 'imported') throw new Error('not imported');
      tickets.outbox.length = 0;
      expect(expectOk(await preview({ comments: record().comments.concat(comment('90')) }))).toEqual({ outcome: 'would_update', ticketId: first.ticketId, number: 'IBU-1', comments: 1 });
      const ctx = new DefaultDomainContextFactory(clock, ids).create({ actor: importer });
      expectOk(await messages.save(expectOk(Message.internalNote({ ticketId: first.ticketId, productId: PRODUCT, agentId: ADA, body: 'Picked up here' }, ctx))));
      expect(expectOk(await preview())).toEqual({ outcome: 'skipped', ticketId: first.ticketId, number: 'IBU-1', reason: 'answered_in_tasuke' });
      expect(await threadOf(first.ticketId)).toHaveLength(5);
    });

    it('answers that a new pass would leave unchanged a ticket the source did not change, as the real run does', async () => {
      const first = expectOk(await run());
      if (first.outcome !== 'imported') throw new Error('not imported');
      tickets.outbox.length = 0;
      contacts.resolveCalls.length = 0;
      const before = await ticketOf(first.ticketId);
      expect(expectOk(await preview())).toEqual({ outcome: 'skipped', ticketId: first.ticketId, number: 'IBU-1', reason: 'unchanged' });
      expect(expectOk(await preview({ priority: 'LOW' }))).toEqual({ outcome: 'would_update', ticketId: first.ticketId, number: 'IBU-1', comments: 0 });
      expect(await ticketOf(first.ticketId)).toEqual(before);
      nothingWritten();
      expect(expectOk(await run())).toEqual({ outcome: 'skipped', ticketId: first.ticketId, number: 'IBU-1', reason: 'unchanged' });
    });

    it('answers that a new pass would leave alone a ticket that is CLOSED here, as the real run does', async () => {
      statuses.set(PRODUCT, '00000000-0000-7000-8000-0000000000c7', StatusCategory.CLOSED);
      const first = expectOk(await run({ statusCategory: StatusCategory.CLOSED }));
      if (first.outcome !== 'imported') throw new Error('not imported');
      tickets.outbox.length = 0;
      contacts.resolveCalls.length = 0;
      const later = { statusCategory: StatusCategory.CLOSED, comments: record().comments.concat(comment('90')) };
      expect(expectOk(await preview(later))).toEqual({ outcome: 'skipped', ticketId: first.ticketId, number: 'IBU-1', reason: 'not_modifiable' });
      nothingWritten();
      expect(expectOk(await run(later))).toEqual({ outcome: 'skipped', ticketId: first.ticketId, number: 'IBU-1', reason: 'not_modifiable' });
    });

    it('refuses any actor but the importer', async () => {
      expectErr(await preview({}, { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }), OpenTicketNotAllowedError);
    });
  });

  describe('a ticket that cannot be imported', () => {
    it.each([
      ['a requester without an address: it could not be answered by e-mail', { requester: { name: SECRET_NAME } }, { reason: 'requester_without_email' }],
      ['a blank requester address', { requester: { email: '  ', name: SECRET_NAME } }, { reason: 'requester_without_email' }],
      ['a product that does not take tickets', { productId: OTHER_PRODUCT }, { reason: 'unknown_product' }],
      ['a team that is not the product\'s', { ownerTeamId: '00000000-0000-7000-8000-0000000000b9' }, { reason: 'unknown_team' }],
      ['a mailbox the organization does not have', { mailboxAddress: 'nobody@acme.example.com' }, { reason: 'unknown_mailbox' }],
      ['the mailbox of another product', { mailboxAddress: 'billing@acme.example.com' }, { reason: 'unknown_mailbox' }],
      ['a mailbox of the product that is not connected', { mailboxAddress: 'paused@acme.example.com' }, { reason: 'unknown_mailbox' }],
      ['a category the product has no status for', { statusCategory: StatusCategory.ON_HOLD }, { reason: 'unmapped_status' }],
      ['no comments', { comments: [] }, { reason: 'no_comments' }],
      ['a source id that is not one', { sourceId: 'jane@acme.example.com' }, { reason: 'invalid_data', field: 'externalId' }],
      ['an empty comment', { comments: [comment('1', { body: '   ' })] }, { reason: 'invalid_data', field: 'body' }],
      ['a creation after the import', { createdAt: new Date(NOW.getTime() + 1) }, { reason: 'invalid_data', field: 'createdAt' }],
    ] as const)('rejects %s and writes nothing', async (_, override, expected) => {
      expect(expectOk(await run(override as Partial<ImportedTicketRecord>))).toEqual({ outcome: 'rejected', ...expected });
      expect(tickets.outbox).toEqual([]);
      expect((await tickets.findByExternalId({ productId: PRODUCT, source: 'EMAIL', externalId: 'zendesk:12345' })).isNone()).toBe(true);
      expect(logger.warnings.map((line) => line.event)).toEqual(['ticket_import_rejected']);
      expect(JSON.stringify(logger.lines())).not.toContain(SECRET_EMAIL);
    });

    it('refuses any actor but the importer', async () => {
      const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [HELP_DESK] };
      expectErr(await run({}, agent), OpenTicketNotAllowedError);
      expectErr(await run({}, { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }), OpenTicketNotAllowedError);
      expect(tickets.outbox).toEqual([]);
      expect(contacts.resolveCalls).toEqual([]);
    });
  });

  describe('a new pass over a ticket imported before (idempotent, §2 and §10)', () => {
    const first = async () => {
      const outcome = expectOk(await run());
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      tickets.outbox.length = 0;
      return outcome;
    };

    it('changes nothing when the source did not change', async () => {
      const { ticketId } = await first();
      const before = await ticketOf(ticketId);
      expect(expectOk(await run())).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'unchanged' });
      expect(await ticketOf(ticketId)).toEqual(before);
      expect(await threadOf(ticketId)).toHaveLength(4);
    });

    it('adds only the new comments and takes the new status, priority and subject, recording no event and spending no number', async () => {
      const { ticketId } = await first();
      const later = record().comments.concat(comment('90', { author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' } }));
      const outcome = expectOk(await run({ comments: later, statusCategory: StatusCategory.SOLVED, statusChangedAt: at(95), priority: 'LOW', subject: 'Solved' }));
      expect(outcome).toEqual({ outcome: 'updated', ticketId, number: 'IBU-1', comments: 1, attachmentsSkipped: [] });
      expect(await ticketOf(ticketId)).toMatchObject({ state: { statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 3 }, priority: 'LOW', subject: 'Solved', statusChangedAt: at(95), lastMessageAt: at(90), messageCount: 5, retentionStartsAt: NOW });
      expect((await threadOf(ticketId)).map((message) => message.externalId)).toEqual(['zendesk:1', 'zendesk:2', 'zendesk:3', 'zendesk:4', 'zendesk:90']);
      expect(tickets.outbox).toEqual([]);
      expect(messages.outbox).toEqual([]);
      expect(expectOk(await run({ sourceId: '777' }))).toMatchObject({ number: 'IBU-2' });
    });

    it('leaves alone a ticket that has a message written in Tasuke since: Tasuke is its source of truth now', async () => {
      const { ticketId } = await first();
      const ctx = new DefaultDomainContextFactory(clock, ids).create({ actor: importer });
      expectOk(await messages.save(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Picked up here' }, ctx))));
      const before = await ticketOf(ticketId);
      expect(expectOk(await run({ comments: record().comments.concat(comment('90')), priority: 'LOW' }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'answered_in_tasuke' });
      expect(await ticketOf(ticketId)).toEqual(before);
      expect(await threadOf(ticketId)).toHaveLength(5);
    });

    it('leaves alone a ticket that is CLOSED here (immutable)', async () => {
      statuses.set(PRODUCT, '00000000-0000-7000-8000-0000000000c7', StatusCategory.CLOSED);
      const outcome = expectOk(await run({ statusCategory: StatusCategory.CLOSED }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect(expectOk(await run({ statusCategory: StatusCategory.CLOSED, comments: record().comments.concat(comment('90')) }))).toEqual({ outcome: 'skipped', ticketId: outcome.ticketId, number: 'IBU-1', reason: 'not_modifiable' });
      expect(await threadOf(outcome.ticketId)).toHaveLength(4);
    });

    // ADR-0078 §8: the retention window of a ticket a later pass resolves counts from that pass, never from the source's date nor from the first import.
    it.each([StatusCategory.SOLVED, StatusCategory.CLOSED])('starts the retention of an open ticket a later pass moves to %s at that pass', async (statusCategory) => {
      statuses.set(PRODUCT, '00000000-0000-7000-8000-0000000000c7', StatusCategory.CLOSED);
      const { ticketId } = await first();
      clock.advance({ minutes: 60 });
      const refreshedAt = clock.now();
      expect(expectOk(await run({ statusCategory, statusChangedAt: at(95), comments: record().comments.concat(comment('90')) }))).toMatchObject({ outcome: 'updated' });
      expect(await ticketOf(ticketId)).toMatchObject({ state: { statusCategory }, statusChangedAt: at(95), retentionStartsAt: refreshedAt });
    });

    it('keeps no retention start when a later pass keeps the ticket open', async () => {
      const { ticketId } = await first();
      clock.advance({ minutes: 60 });
      expect(expectOk(await run({ statusCategory: StatusCategory.OPEN, statusChangedAt: at(95), comments: record().comments.concat(comment('90')) }))).toMatchObject({ outcome: 'updated' });
      expect(await ticketOf(ticketId)).toMatchObject({ state: { statusCategory: 'OPEN' }, retentionStartsAt: null });
    });

    it('leaves alone a ticket discarded here as not modifiable, even when a pass would solve it while it has open escalations, and the dry run says the same', async () => {
      const outcome = expectOk(await run({ statusCategory: StatusCategory.NEW })); // only a NEW ticket can be discarded
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      const { ticketId } = outcome;
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.discard('SPAM', new DefaultDomainContextFactory(clock, ids).create({ actor: importer })));
      expectOk(await tickets.save(ticket));
      escalations.open(ticketId);
      tickets.outbox.length = 0;
      contacts.resolveCalls.length = 0;
      const before = await ticketOf(ticketId);
      source.files.set('f9', PNG);
      for (const statusCategory of [StatusCategory.SOLVED, StatusCategory.OPEN]) {
        const later = record({ statusCategory, comments: record().comments.concat(comment('90', { attachments: [file('f9')] })) });
        expect(expectOk(await useCase.preview({ actor: importer, record: later }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'not_modifiable' });
        expect(expectOk(await useCase.execute({ actor: importer, record: later }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'not_modifiable' });
      }
      expect(await ticketOf(ticketId)).toEqual(before);
      expect(await threadOf(ticketId)).toHaveLength(4);
      expect(tickets.outbox).toEqual([]);
      expect(contacts.resolveCalls).toEqual([]); // known before any contact is resolved or file downloaded
      expect(source.asked).toEqual([]);
    });
  });

  // ADR-0078 §1, §10: without --include-closed the source hands a solved or closed ticket over only to refresh one an earlier pass imported.
  describe('a ticket solved or closed in the source, handed over only if it was imported before (onlyIfImported)', () => {
    const solvedLater = (override: Partial<ImportedTicketRecord> = {}): Partial<ImportedTicketRecord> => ({
      onlyIfImported: true,
      statusCategory: StatusCategory.SOLVED,
      statusChangedAt: at(95),
      comments: record().comments.concat(comment('90', { author: { kind: 'AGENT', email: 'ada@acme.example.com', name: 'Ada' } })),
      ...override,
    });
    const first = async () => {
      const outcome = expectOk(await run());
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      tickets.outbox.length = 0;
      contacts.resolveCalls.length = 0;
      return outcome;
    };

    it.each([[{}], [{ onlyIfImported: true }]])('leaves out one whose person was erased here, new or to refresh, and the dry run says the same (ADR-0191 §8)', async (override) => {
      source.files.set('f1', PNG);
      const again = { ...override, comments: [comment('1', { attachments: [file('f1')] })] };
      erasedImports.add(`zendesk:${record().sourceId}`);
      expect(expectOk(await useCase.preview({ actor: importer, record: record(again) }))).toEqual({ outcome: 'left_out', reason: 'erased' });
      expect(expectOk(await run(again))).toEqual({ outcome: 'left_out', reason: 'erased' });
      expect([tickets.outbox, contacts.resolveCalls, source.asked]).toEqual([[], [], []]);
    });

    it('leaves out one that was never imported: nothing is created, resolved, downloaded or numbered, and the dry run says the same', async () => {
      source.files.set('f1', PNG);
      const neverImported = solvedLater({ comments: [comment('1', { attachments: [file('f1')] })] });
      expect(expectOk(await useCase.preview({ actor: importer, record: record(neverImported) }))).toEqual({ outcome: 'left_out', reason: 'not_imported' });
      expect(expectOk(await run(neverImported))).toEqual({ outcome: 'left_out', reason: 'not_imported' });
      expect(tickets.outbox).toEqual([]);
      expect(contacts.resolveCalls).toEqual([]);
      expect(source.asked).toEqual([]);
      expect((await tickets.findByExternalId({ productId: PRODUCT, source: 'EMAIL', externalId: 'zendesk:12345' })).isNone()).toBe(true);
      expect(expectOk(await run({ sourceId: '777' }))).toMatchObject({ number: 'IBU-1' });
    });

    it('leaves out one never imported before checking it, so a record that would be rejected is still only left out', async () => {
      expect(expectOk(await run(solvedLater({ requester: { name: SECRET_NAME } })))).toEqual({ outcome: 'left_out', reason: 'not_imported' });
      expect(logger.warnings).toEqual([]);
    });

    it('moves one imported before to the SOLVED category with its new comments, as the dry run predicts', async () => {
      const { ticketId } = await first();
      expect(expectOk(await useCase.preview({ actor: importer, record: record(solvedLater()) }))).toEqual({ outcome: 'would_update', ticketId, number: 'IBU-1', comments: 1 });
      expect(expectOk(await run(solvedLater()))).toEqual({ outcome: 'updated', ticketId, number: 'IBU-1', comments: 1, attachmentsSkipped: [] });
      expect(await ticketOf(ticketId)).toMatchObject({ state: { statusId: SOLVED_STATUS, statusCategory: 'SOLVED' }, statusChangedAt: at(95), messageCount: 5 });
      expect(tickets.outbox).toEqual([]);
    });

    it('leaves alone one answered in Tasuke since', async () => {
      const { ticketId } = await first();
      const ctx = new DefaultDomainContextFactory(clock, ids).create({ actor: importer });
      expectOk(await messages.save(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Picked up here' }, ctx))));
      const before = await ticketOf(ticketId);
      expect(expectOk(await run(solvedLater()))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'answered_in_tasuke' });
      expect(await ticketOf(ticketId)).toEqual(before);
    });

    it('answers whether a ticket of the source was imported before, by product and source id', async () => {
      await first();
      expect(await useCase.wasImported({ system: 'ZENDESK', sourceId: '12345', productId: PRODUCT })).toBe(true);
      expect(await useCase.wasImported({ system: 'ZENDESK', sourceId: '12345', productId: OTHER_PRODUCT })).toBe(false);
      expect(await useCase.wasImported({ system: 'ZENDESK', sourceId: '999', productId: PRODUCT })).toBe(false);
      expect(await useCase.wasImported({ system: 'ZENDESK', sourceId: 'not-an-id', productId: 'nope' })).toBe(false);
    });
  });

  // Golden rule 6: a refresh never moves a ticket to SOLVED (or CLOSED) while it has open escalations; it is left for a later pass.
  describe('a new pass that would solve a ticket with open escalations (golden rule 6)', () => {
    it('leaves it alone, comments included, and the dry run says the same', async () => {
      statuses.set(PRODUCT, '00000000-0000-7000-8000-0000000000c7', StatusCategory.CLOSED);
      const outcome = expectOk(await run());
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      const { ticketId } = outcome;
      escalations.open(ticketId);
      const before = await ticketOf(ticketId);
      for (const statusCategory of [StatusCategory.SOLVED, StatusCategory.CLOSED]) {
        const later = record({ statusCategory, comments: record().comments.concat(comment('90')) });
        expect(expectOk(await useCase.preview({ actor: importer, record: later }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'open_escalations' });
        expect(expectOk(await useCase.execute({ actor: importer, record: { ...later, onlyIfImported: true } }))).toEqual({ outcome: 'skipped', ticketId, number: 'IBU-1', reason: 'open_escalations' });
      }
      expect(await ticketOf(ticketId)).toEqual(before);
      expect(await threadOf(ticketId)).toHaveLength(4);
    });

    it('still refreshes it when the pass does not solve it', async () => {
      const outcome = expectOk(await run());
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      escalations.open(outcome.ticketId);
      expect(expectOk(await run({ priority: 'LOW', comments: record().comments.concat(comment('90')) }))).toMatchObject({ outcome: 'updated', comments: 1 });
    });
  });

  describe('the files of the comments (ADR-0078 §8, ADR-0049)', () => {
    const imported = async (override: Partial<ImportedTicketRecord>) => {
      const outcome = expectOk(await run(override));
      if (outcome.outcome !== 'imported') throw new Error(`not imported: ${JSON.stringify(outcome)}`);
      return outcome;
    };
    const filesOf = async (messageId: string) => (await attachments.findByMessages([messageId])).map((each) => each.toSnapshot());

    it('stores each file through the attachment store, linked at once to its imported message, by the type its bytes show, and schedules their expiry', async () => {
      source.files.set('f1', PNG);
      const outcome = await imported({ comments: [comment('1', { attachments: [file('f1', { contentType: 'application/octet-stream' })] }), comment('2')] });
      expect(outcome.attachmentsSkipped).toEqual([]);
      const [first, second] = await threadOf(outcome.ticketId);
      expect(first?.attachmentIds).toHaveLength(1);
      expect(second?.attachmentIds).toEqual([]);
      const jane = await contactOf(SECRET_EMAIL);
      expect(await filesOf(first?.id as string)).toEqual([
        // ADR-0109 §1: its row remembers its id in Zendesk, so a later `--resync --files` knows the message has it
        expect.objectContaining({ id: first?.attachmentIds[0], ticketId: outcome.ticketId, messageId: first?.id, state: 'LINKED', filename: SECRET_FILE, type: 'png', size: PNG.length, uploadedBy: jane, uploadedAt: NOW, externalId: 'zendesk:f1' }),
      ]);
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: first?.attachmentIds[0] as string })).toBe(true);
      expect([...store.contentTypes.values()]).toEqual(['image/png']); // the type its bytes show, not the one the source declared
      expect(scheduler.pending().map((task) => task.type)).toEqual([EXPIRE_ATTACHMENTS_TASK]);
      expect(source.asked).toEqual(['f1']);
    });

    it('keeps the file of an IMPORTED author with nobody of this organization as its uploader', async () => {
      source.files.set('f1', PNG);
      const outcome = await imported({ comments: [comment('1'), comment('2', { author: { kind: 'AGENT', name: 'Zed Agent' }, attachments: [file('f1')] })] });
      const second = (await threadOf(outcome.ticketId))[1];
      expect((await filesOf(second?.id as string)).map((each) => each.uploadedBy)).toEqual([IMPORTED_UPLOADER]);
    });

    it('says of an Excel workbook of before 2007 with macros that it is the macros (ADR-0180)', async () => {
      Object.assign(limits, { maxFileBytes: 100_000, maxInboundMessageBytes: 100_000 });
      source.files.set('macros', xlsOf([XLS_SHEETS.macroSheet]));
      source.files.set('clean', xlsOf());
      const outcome = await imported({ comments: [comment('1', { attachments: [file('macros', { fileName: 'planilla.xls' }), file('clean', { fileName: 'ventas.xls' })] })] });
      expect(outcome.attachmentsSkipped).toEqual([{ commentSourceId: '1', fileName: 'planilla.xls', reason: 'macros' }]);
      expect((await threadOf(outcome.ticketId))[0]?.attachmentIds).toHaveLength(1);
    });

    it('imports the ticket without a file it could not download, is too large, has a refused type or is empty, and reports each by comment and name', async () => {
      source.files.set('ok', PNG);
      source.files.set('exe', EXE);
      source.files.set('big', new Uint8Array(65).fill(0x41));
      source.files.set('empty', new Uint8Array(0));
      const declaredBig = file('declared', { size: 1_000_000 });
      const outcome = await imported({
        comments: [comment('1', { attachments: [file('ok'), file('gone', { fileName: 'gone.pdf' }), file('exe', { fileName: 'tool.exe' }), declaredBig] }), comment('2', { attachments: [file('big', { fileName: 'big.txt', size: 10 }), file('empty', { fileName: 'empty.txt' })] })],
      });
      expect(outcome.attachmentsSkipped).toEqual([
        { commentSourceId: '1', fileName: 'gone.pdf', reason: 'unavailable' },
        { commentSourceId: '1', fileName: 'tool.exe', reason: 'type_not_allowed' },
        { commentSourceId: '1', fileName: SECRET_FILE, reason: 'too_large' },
        { commentSourceId: '2', fileName: 'big.txt', reason: 'too_large' },
        { commentSourceId: '2', fileName: 'empty.txt', reason: 'empty' },
      ]);
      expect(source.asked).not.toContain('declared'); // larger than the limit by what the source says: never downloaded
      const [first, second] = await threadOf(outcome.ticketId);
      expect(first?.attachmentIds).toHaveLength(1);
      expect(second?.attachmentIds).toEqual([]);
      expect(store.deleted).toEqual([]);
      expect(logger.infos).toEqual([{ event: 'ticket_imported', fields: { number: 'IBU-1', externalId: 'zendesk:12345', comments: 2, files: 1, skippedFiles: 5 } }]);
      expect(JSON.stringify(logger.lines())).not.toMatch(/gone\.pdf|tool\.exe|card-statement|big\.txt/);
    });

    it('takes no more files per comment than the limit, and reports the others', async () => {
      for (const id of ['a', 'b', 'c', 'd']) source.files.set(id, PNG);
      const outcome = await imported({ comments: [comment('1', { attachments: ['a', 'b', 'c', 'd'].map((id) => file(id, { fileName: `${id}.png` })) })] });
      expect(outcome.attachmentsSkipped).toEqual([{ commentSourceId: '1', fileName: 'd.png', reason: 'too_many' }]);
      expect((await threadOf(outcome.ticketId))[0]?.attachmentIds).toHaveLength(3);
    });

    it('imports a comment with files and no text as a message with files only, and with the no-text placeholder when none of its files could be kept', async () => {
      source.files.set('f1', PNG);
      const outcome = await imported({ comments: [comment('1', { body: '', attachments: [file('f1')] }), comment('2', { body: '  ', attachments: [file('gone')] })] });
      const [first, second] = await threadOf(outcome.ticketId);
      expect({ body: first?.body, files: first?.attachmentIds.length }).toEqual({ body: '', files: 1 });
      expect({ body: second?.body, files: second?.attachmentIds.length }).toEqual({ body: NO_TEXT, files: 0 });
      expect((await ticketOf(outcome.ticketId)).excerpt).toBe(NO_TEXT);
    });

    it('deletes the bytes it stored when the ticket is not written after all', async () => {
      source.files.set('f1', PNG);
      expect(expectOk(await run({ createdAt: new Date(NOW.getTime() + 1), comments: [comment('1', { attachments: [file('f1')] })] }))).toMatchObject({ outcome: 'rejected', field: 'createdAt' });
      expect(store.deleted).toHaveLength(1);
      expect(store.has(store.deleted[0] as { tenantId: typeof TEST_TENANT_ID; attachmentId: string })).toBe(false);
      expect(await attachments.findByIds([store.deleted[0]?.attachmentId as string])).toEqual([]);
    });

    // R3-003: ADR-0049 caps the total of an inbound message, not only each file.
    it('keeps the files of a comment while their total fits the inbound message limit, and reports the one that would pass it', async () => {
      const forty = (fill: number) => Uint8Array.from([...PNG, ...new Array<number>(24).fill(fill)]);
      source.files.set('a', forty(1));
      source.files.set('b', forty(2));
      source.files.set('c', forty(3));
      const outcome = await imported({ comments: [comment('1', { attachments: ['a', 'b', 'c'].map((id) => file(id, { fileName: `${id}.png`, size: 40 })) })] });
      expect(outcome.attachmentsSkipped).toEqual([{ commentSourceId: '1', fileName: 'c.png', reason: 'too_large' }]);
      expect((await threadOf(outcome.ticketId))[0]?.attachmentIds).toHaveLength(2);
      expect(source.asked).toEqual(['a', 'b', 'c']);
    });

    it('counts the total per comment: a later comment starts again from zero', async () => {
      const forty = Uint8Array.from([...PNG, ...new Array<number>(24).fill(7)]);
      for (const id of ['a', 'b', 'c']) source.files.set(id, forty);
      const outcome = await imported({ comments: [comment('1', { attachments: [file('a', { size: 40 }), file('b', { size: 40 })] }), comment('2', { attachments: [file('c', { size: 40 })] })] });
      expect(outcome.attachmentsSkipped).toEqual([]);
      expect((await threadOf(outcome.ticketId)).map((message) => message.attachmentIds.length)).toEqual([2, 1]);
    });

    // ADR-0105 §4: a comment whose layout places an inline image that was kept and that a browser draws is MARKDOWN, the image where it stood.
    describe('inline images placed in the text (ADR-0105 §4)', () => {
      const PDF = new TextEncoder().encode('%PDF-1.4\n%âã\n1 0 obj\n');
      const TEXT = (text: string) => ({ kind: 'TEXT' as const, text });
      const IMAGE = (sourceId: string, alt: string) => ({ kind: 'IMAGE' as const, sourceId, alt });
      const onlyMessage = async (placed: ImportedCommentRecord) => {
        const outcome = await imported({ comments: [placed] });
        const [message] = await messages.findByTicket(outcome.ticketId);
        return { outcome, message: message as Message, snapshot: (message as Message).toSnapshot() };
      };

      it('stores it as MARKDOWN with each kept image where it stood and the text as the customer wrote it, literal', async () => {
        source.files.set('i1', PNG);
        const body = '# Paso 1\nMe sale *esto*:\n\nMira!\n\nGracias';
        const { message, snapshot, outcome } = await onlyMessage(
          comment('1', { body, layout: [TEXT('# Paso 1\nMe sale *esto*:\n\nMira!'), IMAGE('i1', 'Captura [1]'), TEXT('\n\nGracias')], attachments: [file('i1', { fileName: 'image001.png' })] }),
        );
        const [image] = snapshot.attachmentIds;
        expect(snapshot).toMatchObject({ bodyFormat: 'MARKDOWN', body: `\\# Paso 1\nMe sale \\*esto\\*:\n\nMira!![Captura \\[1\\]](attachment:${String(image)})\n\nGracias` });
        expect(message.plainText()).toBe('# Paso 1\nMe sale *esto*:\n\nMira![image: Captura [1]]\n\nGracias');
        expect(message.inlineReferences()).toEqual({ images: [image], files: [] });
        expect((await ticketOf(outcome.ticketId)).excerpt).toBe('# Paso 1 Me sale *esto*: Mira! Gracias'); // the text without its images
      });

      it('gives an image without alternative text the name of its file', async () => {
        source.files.set('i1', PNG);
        const { snapshot } = await onlyMessage(comment('1', { body: '', layout: [IMAGE('i1', ' ')], attachments: [file('i1', { fileName: 'pantallazo.png' })] }));
        expect(snapshot).toMatchObject({ bodyFormat: 'MARKDOWN', body: `![pantallazo.png](attachment:${String(snapshot.attachmentIds[0])})` });
      });

      it('leaves out of the text an image it did not keep, and stays PLAIN when no image is left', async () => {
        const { snapshot, outcome } = await onlyMessage(comment('1', { body: 'Hola\n\nChao', layout: [TEXT('Hola\n\n'), IMAGE('gone', 'Captura'), TEXT('\n\nChao')], attachments: [file('gone', { fileName: 'image001.png' })] }));
        expect(snapshot).toMatchObject({ bodyFormat: 'PLAIN', body: 'Hola\n\nChao', attachmentIds: [] });
        expect(outcome.attachmentsSkipped).toEqual([{ commentSourceId: '1', fileName: 'image001.png', reason: 'unavailable' }]);
      });

      it('leaves out of the text a kept file a browser does not draw inline, which stays listed under the message', async () => {
        source.files.set('i1', PNG);
        source.files.set('doc', PDF);
        const both = await onlyMessage(comment('1', { body: 'a\n\nb', layout: [TEXT('a\n\n'), IMAGE('doc', 'doc'), TEXT('\n\nb'), IMAGE('i1', 'img')], attachments: [file('doc', { fileName: 'doc.pdf' }), file('i1')] }));
        const [pdf, png] = both.snapshot.attachmentIds;
        expect(both.snapshot).toMatchObject({ bodyFormat: 'MARKDOWN', body: `a\n\nb![img](attachment:${String(png)})`, attachmentIds: [pdf, png] });
        expect(both.message.inlineReferences().images).toEqual([png]);
      });

      it('stays PLAIN when the only image it placed is a file a browser does not draw inline', async () => {
        source.files.set('doc', PDF);
        const pdfOnly = await onlyMessage(comment('2', { body: 'a', layout: [TEXT('a'), IMAGE('doc', 'doc')], attachments: [file('doc', { fileName: 'doc.pdf' })] }));
        expect(pdfOnly.snapshot).toMatchObject({ bodyFormat: 'PLAIN', body: 'a' });
        expect(pdfOnly.snapshot.attachmentIds).toHaveLength(1);
      });

      it('falls back to the PLAIN text, its images listed under it, when the markdown would pass the limit of a MARKDOWN body: the ticket is never refused for it', async () => {
        source.files.set('i1', PNG);
        const stars = '*'.repeat(13_000); // 13 000 characters as text, 26 000 escaped
        const { snapshot, outcome } = await onlyMessage(comment('1', { body: stars, layout: [TEXT(stars), IMAGE('i1', 'img')], attachments: [file('i1')] }));
        expect(outcome.outcome).toBe('imported');
        expect(snapshot).toMatchObject({ bodyFormat: 'PLAIN', body: stars });
        expect(snapshot.attachmentIds).toHaveLength(1);
      });

      // ADR-0108 §5: the link marks of a PLAIN comment go with its message; a MARKDOWN one has its links in its markdown.
      it('stores the link marks of a PLAIN comment with its message', async () => {
        const links = [{ start: 4, length: 7, hiddenStart: 11, hiddenLength: 25, href: 'https://a.example/guia' }];
        const plain = await onlyMessage(comment('1', { body: 'Lee la guía [https://a.example/guia]', links }));
        expect(plain.snapshot).toMatchObject({ bodyFormat: 'PLAIN', links });
      });

      it('writes a link of a MARKDOWN comment as a link of its markdown, with no marks', async () => {
        source.files.set('i1', PNG);
        const body = 'Lee a*b [https://a.example/guia]';
        const markdown = await onlyMessage(
          comment('2', { body, links: [{ start: 4, length: 3, hiddenStart: 7, hiddenLength: 25, href: 'https://a.example/guia' }], layout: [TEXT('Lee '), { kind: 'LINK', text: 'a*b', href: 'https://a.example/guia' }, IMAGE('i1', 'img')], attachments: [file('i1')] }),
        );
        expect(markdown.snapshot).toMatchObject({ bodyFormat: 'MARKDOWN', body: `Lee [a\\*b](https://a.example/guia)![img](attachment:${String(markdown.snapshot.attachmentIds[0])})` });
        expect(markdown.snapshot).not.toHaveProperty('links');
      });

      it('keeps a comment without a layout PLAIN, whatever its text looks like', async () => {
        source.files.set('i1', PNG);
        const { snapshot } = await onlyMessage(comment('1', { body: '**hola** ![x](attachment:y)', attachments: [file('i1')] }));
        expect(snapshot).toMatchObject({ bodyFormat: 'PLAIN', body: '**hola** ![x](attachment:y)' });
      });
    });

    // R3-002: a fault (not a business outcome) still leaves no orphaned bytes behind.
    describe('a fault while the files are stored or the ticket is written', () => {
      const twoFiles = () => ({ comments: [comment('1', { attachments: [file('f1'), file('f2')] })] });
      const forgotten = () => store.deleted.map((key) => key.attachmentId);
      beforeEach(() => {
        source.files.set('f1', PNG);
        source.files.set('f2', PNG);
      });

      it('deletes the bytes it stored when the source throws on a later file, and writes nothing', async () => {
        const open = source.open.bind(source);
        vi.spyOn(source, 'open').mockImplementation((ref) => (ref.sourceId === 'f2' ? Promise.reject(new Error('socket hang up')) : open(ref)));
        await expect(run(twoFiles())).rejects.toThrow('socket hang up');
        expect(forgotten()).toHaveLength(1);
        expect(store.has(store.deleted[0] as { tenantId: typeof TEST_TENANT_ID; attachmentId: string })).toBe(false);
        expect(tickets.outbox).toEqual([]);
      });

      it('imports the ticket with the files the antivirus did not answer for held, and schedules one scan (ADR-0193 §2)', async () => {
        let scans = 0;
        const scannedIds: string[] = [];
        scanner = { scan: (_, attachmentId) => (scannedIds.push(attachmentId), ++scans === 2 ? Promise.reject(new MalwareScannerUnavailable()) : Promise.resolve(ScanStatus.CLEAN)) };
        const { ticketId } = await imported(twoFiles());
        const [message] = await messages.findByTicket(ticketId);
        const files = await attachments.findByMessages([message?.id as string]);
        expect(files.map((row) => row.toSnapshot().scanStatus)).toEqual([ScanStatus.CLEAN, ScanStatus.PENDING]);
        expect(files.map((row) => row.id)).toEqual(scannedIds);
        expect(scans).toBe(2);
        expect(scheduler.pending().map((task) => task.type).sort()).toEqual([EXPIRE_ATTACHMENTS_TASK, SCAN_HELD_ATTACHMENTS_TASK].sort());
      });

      it('asks the antivirus once about a ticket when it does not answer', async () => {
        let scans = 0;
        scanner = { scan: () => ((scans += 1), Promise.reject(new MalwareScannerUnavailable())) };
        await imported(twoFiles());
        expect(scans).toBe(1);
      });

      it('deletes the bytes it stored when the scanner throws on a later file', async () => {
        let scans = 0;
        scanner = { scan: () => (++scans === 2 ? Promise.reject(new Error('scanner down')) : Promise.resolve(ScanStatus.NOT_SCANNED)) };
        await expect(run(twoFiles())).rejects.toThrow('scanner down');
        expect(forgotten()).toHaveLength(1);
        expect(tickets.outbox).toEqual([]);
      });

      it('deletes the bytes of every file, the one being written included, when the store throws mid-way', async () => {
        const put = store.put.bind(store);
        let puts = 0;
        vi.spyOn(store, 'put').mockImplementation((...args) => (++puts === 2 ? Promise.reject(new Error('store down')) : put(...args)));
        await expect(run(twoFiles())).rejects.toThrow('store down');
        expect(forgotten()).toHaveLength(2);
        expect(tickets.outbox).toEqual([]);
      });

      it('deletes the bytes it stored when the unit of work throws, and writes nothing', async () => {
        vi.spyOn(unitOfWork, 'run').mockRejectedValue(new Error('transaction aborted'));
        const savedMessages = vi.spyOn(messages, 'save');
        await expect(run(twoFiles())).rejects.toThrow('transaction aborted');
        expect(forgotten()).toHaveLength(2);
        expect(store.deleted.every((key) => !store.has(key))).toBe(true);
        expect(tickets.snapshots()).toEqual([]);
        expect((await tickets.findByExternalId({ productId: PRODUCT, source: 'EMAIL', externalId: 'zendesk:12345' })).isNone()).toBe(true);
        expect(savedMessages).not.toHaveBeenCalled();
        expect(await attachments.findByIds(forgotten())).toEqual([]);
        expect(tickets.outbox).toEqual([]);
      });

      it('deletes the bytes of the comments it was adding when the unit of work throws on a new pass', async () => {
        await imported({ comments: [comment('1')] });
        vi.spyOn(unitOfWork, 'run').mockRejectedValue(new Error('transaction aborted'));
        await expect(run({ comments: [comment('1'), comment('2', { attachments: [file('f1')] })] })).rejects.toThrow('transaction aborted');
        expect(forgotten()).toHaveLength(1);
      });
    });

    it('downloads on a new pass only the files of the comments it adds', async () => {
      source.files.set('f1', PNG);
      source.files.set('f9', PNG);
      await imported({ comments: [comment('1', { attachments: [file('f1')] })] });
      const outcome = expectOk(await run({ comments: [comment('1', { attachments: [file('f1')] }), comment('9', { attachments: [file('f9'), file('gone', { fileName: 'gone.pdf' })] })] }));
      expect(outcome).toMatchObject({ outcome: 'updated', comments: 1, attachmentsSkipped: [{ commentSourceId: '9', fileName: 'gone.pdf', reason: 'unavailable' }] });
      expect(source.asked).toEqual(['f1', 'f9', 'gone']);
      if (outcome.outcome !== 'updated') return;
      const added = (await threadOf(outcome.ticketId))[1];
      expect((await filesOf(added?.id as string)).map((each) => each.state)).toEqual(['LINKED']);
    });
  });

  describe('the authors of the comments (ADR-0078 §4)', () => {
    it('writes an end user\'s comment as a contact: the requester, or the contact of their address; without an address, an IMPORTED author with their name', async () => {
      const outcome = expectOk(await run({ comments: [comment('1'), comment('2', { author: { kind: 'END_USER', email: 'Boss@ACME.example.com', name: 'The Boss' } }), comment('3', { author: { kind: 'END_USER', name: 'Walk-in Customer' } })] }));
      if (outcome.outcome !== 'imported') throw new Error('not imported');
      expect((await threadOf(outcome.ticketId)).map((message) => message.author)).toEqual([
        { type: 'CONTACT', id: await contactOf(SECRET_EMAIL) },
        { type: 'CONTACT', id: await contactOf('boss@acme.example.com') },
        { type: 'IMPORTED', displayName: 'Walk-in Customer' },
      ]);
    });

    it('rejects the ticket when an end user\'s address cannot be a contact: an end user is never written as somebody without one', async () => {
      contacts.failFor('boss@acme.example.com', new InvalidTicketDataError('contact'));
      expect(expectOk(await run())).toEqual({ outcome: 'rejected', reason: 'invalid_data', field: 'contact' });
      expect(tickets.outbox).toEqual([]);
    });

    it('hands back a lost race for an end user\'s contact, so the command can run the ticket again', async () => {
      contacts.failFor('boss@acme.example.com', new RequesterConflictError());
      expectErr(await run(), RequesterConflictError);
      expect(tickets.outbox).toEqual([]);
    });
  });

  describe('the requester\'s contact', () => {
    it('rejects the ticket when the requester cannot be a contact', async () => {
      contacts.failFor(SECRET_EMAIL, new InvalidTicketDataError('contact'));
      expect(expectOk(await run())).toEqual({ outcome: 'rejected', reason: 'invalid_data', field: 'contact' });
      expect(JSON.stringify(logger.lines())).not.toContain(SECRET_EMAIL);
    });

    it('hands back a lost race or a stale write of the requester\'s contact, downloading and writing nothing', async () => {
      for (const error of [new RequesterConflictError(), new ConcurrencyError('Contact', '00000000-0000-7000-8000-0000000000f2')]) {
        contacts.failWith(error);
        const outcome = await run();
        expect(outcome.isErr() && outcome.unwrapErr()).toBe(error);
      }
      expect(tickets.outbox).toEqual([]);
      expect(source.asked).toEqual([]);
    });

    it('rejects the ticket when the resolved contact has no snapshot', async () => {
      contacts.add({ contactId: '00000000-0000-7000-8000-0000000000f1', email: SECRET_EMAIL, displayName: SECRET_NAME });
      contacts.hideSnapshotOf('00000000-0000-7000-8000-0000000000f1');
      expect(expectOk(await run())).toEqual({ outcome: 'rejected', reason: 'invalid_data', field: 'contactId' });
    });
  });

  it('rejects a ticket that repeats the source id of a comment, writing nothing: one comment is never two messages', async () => {
    expect(expectOk(await run({ comments: [comment('1'), comment('2'), comment('2', { body: 'Edited' })] }))).toEqual({ outcome: 'rejected', reason: 'invalid_data', field: 'comments' });
    expect(tickets.outbox).toEqual([]);
  });
});
