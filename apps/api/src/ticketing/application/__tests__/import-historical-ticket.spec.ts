import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeContactDirectory,
  FakeImportAgentDirectory,
  FakeImportMailboxDirectory,
  FakeProductIntakeDirectory,
  FakeProductTeamDirectory,
  FakeStatusDirectory,
  FakeTeamDirectory,
} from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { OpenTicketNotAllowedError } from '../../domain/ticketing.errors.js';
import { ImportHistoricalTicket } from '../import-historical-ticket.js';
import type { ImportedCommentRecord, ImportedTicketRecord } from '../ports/ticket-import.source.js';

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

const importer: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' };

const comment = (sourceId: string, override: Partial<ImportedCommentRecord> = {}): ImportedCommentRecord => ({
  sourceId,
  public: true,
  author: { kind: 'END_USER', email: SECRET_EMAIL, name: SECRET_NAME },
  body: SECRET_BODY,
  createdAt: at(Number(sourceId)),
  notificationMessageIds: [],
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
    useCase = new ImportHistoricalTicket(tickets, messages, numbers, intake, productTeams, teams, statuses, contacts, agents, mailboxes, conversations, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), logger);
  });

  const run = (override: Partial<ImportedTicketRecord> = {}, actor: ActorRef = importer) => useCase.execute({ actor, record: record(override), correlationId: 'import-run-1' });
  const ticketOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const threadOf = async (ticketId: string) => (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot());
  const contactOf = async (email: string) => expectOk(await contacts.resolve({ actor: importer, requester: { email } })).contactId;

  describe('a ticket imported for the first time', () => {
    it('creates it with a new number, its history, the default status of its category on the pinned workflow and the requester as its contact', async () => {
      const outcome = expectOk(await run());
      expect(outcome).toEqual({ outcome: 'imported', ticketId: expect.any(String), number: 'IBU-1', comments: 4 });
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
      expect((await conversations.findByTicket(outcome.ticketId)).unwrap().toSnapshot()).toEqual({ id: outcome.ticketId, version: 1, participants: [], senderAuthenticated: true, threads: [] });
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
      expect(logger.infos).toEqual([{ event: 'ticket_imported', fields: { number: 'IBU-1', externalId: 'zendesk:12345', comments: 4 } }]);
      const logged = JSON.stringify(logger.lines());
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, SECRET_SUBJECT, 'ada@acme.example.com']) expect(logged).not.toContain(secret);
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
      expect(outcome).toEqual({ outcome: 'updated', ticketId, number: 'IBU-1', comments: 1 });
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
  });
});
