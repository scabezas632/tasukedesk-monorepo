import { linearEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import {
  FakeLinearAccessTokens,
  FakeLinearAgentDirectory,
  FakeLinearComments,
  FakeLinearUsers,
  InMemoryLinearCommentRefusalRepository,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../../test/fakes/in-memory-linear.js';
import { FakeStatusDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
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
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { None } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { AddInternalNote } from '../../../../ticketing/application/add-internal-note.js';
import type { ReplyToCustomer } from '../../../../ticketing/application/reply-to-customer.js';
import { TicketAccessPolicy } from '../../../../ticketing/application/ticket-access.policy.js';
import { Ticket } from '../../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../../ticketing/domain/ticket-number.js';
import { MessageSchema } from '../../../../ticketing/infrastructure/persistence/message.schema.js';
import type { MessageDoc } from '../../../../ticketing/infrastructure/persistence/message.schema.js';
import { MongoMessageRepository } from '../../../../ticketing/infrastructure/persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../../../../ticketing/infrastructure/persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import type { TicketDoc } from '../../../../ticketing/infrastructure/persistence/ticket.schema.js';
import { ImportLinearComment } from '../../../application/import-linear-comment.js';
import type { LinearCommentChange } from '../../../application/linear-webhook-events.js';
import type { LinearAgentActor } from '../../../application/ports/linear-ticket-writer.js';
import { LinearCommentLink } from '../../../domain/linear-comment-link.js';
import { LinearProductLink } from '../../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../../domain/linear-ticket-issue.js';
import { TicketingLinearTicketWriter } from '../../ticketing-linear-ticket-writer.js';
import { LinearCommentLinkSchema } from '../linear-comment-link.schema.js';
import type { LinearCommentLinkDoc } from '../linear-comment-link.schema.js';
import { MongoLinearCommentLinkRepository } from '../mongo-linear-comment-link.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const COMMENT = '018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6b';
const ADA_EMAIL = 'ada@acme.example.com';
const ada: LinearAgentActor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const change: LinearCommentChange = { kind: 'COMMENT', action: 'create', commentId: COMMENT, issueId: ISSUE, body: 'Fixed in v2.3', userId: 'grace-1', userEmail: ADA_EMAIL };

/**
 * ADR-0124 §3, §5 on the real replica set, with the real `AddInternalNote` and Mongo stores: the note a comment of Linear becomes and its pair with the comment
 * (`linear_comment_links`, origin LINEAR) are ONE transaction. The ticketing use case runs its own unit of work inside the import's: the shared
 * `MongoTransactionRunner` joins a nested `run` (its AsyncLocalStorage), and Mongoose's ambient session carries every model call, so the ticket, the message,
 * their events, the pair and its event commit together; a pair that cannot be kept (another delivery imported the comment first) rolls all of it back, so the
 * message is never left without its pair (it would then be posted back to Linear).
 */
describe('a Linear comment and its message in one transaction (ImportLinearComment, AddInternalNote, MongoDB)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let linkDocs: Model<LinearCommentLinkDoc>;
  let outbox: Model<OutboxDoc>;
  let commentLinks: MongoLinearCommentLinkRepository;
  let importComment: ImportLinearComment;
  let ticketId: string;
  let contexts: DefaultDomainContextFactory;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    linkDocs = db.connection.model<LinearCommentLinkDoc>('LinearCommentLink', LinearCommentLinkSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messageDocs.init(), linkDocs.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messageDocs.deleteMany({}), linkDocs.deleteMany({}), outbox.deleteMany({})]);
    const clock = new FakeClock(new Date('2026-11-29T12:00:00.000Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...ticketingEventSchemas, ...linearEventSchemas })) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection); // ONE runner, as UNIT_OF_WORK is one provider of the app
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const ticketRepository = new MongoTicketRepository(scoped(tickets), writer);
    const messages = new MongoMessageRepository(scoped(messageDocs), writer);
    commentLinks = new MongoLinearCommentLinkRepository(scoped(linkDocs), writer);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const addInternalNote = new AddInternalNote(ticketRepository, messages, statuses, new TicketAccessPolicy(), unitOfWork, contexts);
    const replyToCustomer: Pick<ReplyToCustomer, 'execute'> = { execute: () => Promise.reject(new Error('not used here')) };

    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: system.nextId(),
          firstMessageBody: 'My VPN drops',
        },
        system,
      ),
    );
    expectOk(await ticketRepository.save(opened));
    ticketId = opened.id;
    await outbox.deleteMany({});

    const links = new InMemoryLinearProductLinkRepository();
    const settings = { workspaceId: WORKSPACE, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content: { publicMessages: true, internalNotes: true }, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, system))));
    const ticketIssues = new InMemoryLinearTicketIssueRepository();
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId: WORKSPACE, teamId: 'team-1', projectId: null } }, system));
    expectOk(issue.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, system));
    expectOk(await ticketIssues.save(issue));

    const users = new FakeLinearUsers();
    users.users.set('grace-1', { id: 'grace-1', email: ADA_EMAIL, app: false });
    importComment = new ImportLinearComment({
      accessTokens: new FakeLinearAccessTokens(),
      links,
      ticketIssues,
      commentLinks,
      refusals: new InMemoryLinearCommentRefusalRepository(),
      users,
      agents: new FakeLinearAgentDirectory().with(ADA_EMAIL, ada),
      tickets: new TicketingLinearTicketWriter({ addInternalNote, replyToCustomer }),
      comments: new FakeLinearComments(),
      unitOfWork,
      clock,
      contexts,
      newCommentId: () => '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d',
      logger: new FakeAppLogger(),
    });
  });

  const stored = () => tickets.collection.findOne({ _id: new mongo.UUID(ticketId) } as never) as Promise<Record<string, unknown>>;
  const written = async () => ({ ticket: await stored(), messages: await messageDocs.countDocuments({}), pairs: await linkDocs.countDocuments({}), events: (await outbox.find().lean()).map((row) => row.type).sort() });
  const receive = () => importComment.execute({ tenantId: TEST_TENANT_ID, workspaceId: WORKSPACE, deliveryId: 'd-1', comment: change });

  it('commits the note, the ticket\'s count, the pair and the events of both together', async () => {
    const outcome = expectOk(await receive());

    expect(outcome).toMatchObject({ kind: 'IMPORTED', reason: 'NOTE' });
    const after = await written();
    expect(after).toMatchObject({ messages: 1, pairs: 1, events: ['linear.comment-imported', 'ticketing.internal-note-added'] });
    expect(after.ticket).toMatchObject({ version: 2, messageCount: 2 });
    const [pair] = await linkDocs.find().lean();
    expect(pair).toMatchObject({ origin: 'LINEAR', status: 'POSTED', linearCommentId: COMMENT, visibility: 'INTERNAL' });
    expect(outcome.kind === 'IMPORTED' ? (await messageDocs.findOne({ _id: new mongo.UUID(outcome.messageId) } as never))?.visibility : undefined).toBe('INTERNAL');
  });

  it('rolls the note back with the pair when another delivery imported the same comment first: no message without its pair, no event of either', async () => {
    // The other delivery's pair is already stored; this run read before it landed (a race the unique index settles).
    const theirs = expectOk(LinearCommentLink.imported({ ticketId, productId: PRODUCT, messageId: '00000000-0000-7000-8000-0000000000f2', visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: COMMENT, reason: 'NOTE' }, contexts.create({ actor: ada })));
    expectOk(await commentLinks.save(theirs));
    await outbox.deleteMany({});
    const before = await written();
    const reads = commentLinks.findByLinearComment.bind(commentLinks);
    let first = true;
    commentLinks.findByLinearComment = (id: string) => {
      if (!first) return reads(id);
      first = false;
      return Promise.resolve(None);
    };

    expectErr(await receive(), ConcurrencyError);

    expect(await written()).toEqual(before);
    expect(before).toMatchObject({ messages: 0, pairs: 1, events: [] }); // the opening message is not stored by this fixture
    expect(before.ticket).toMatchObject({ version: 1, messageCount: 1 });
  });
});
