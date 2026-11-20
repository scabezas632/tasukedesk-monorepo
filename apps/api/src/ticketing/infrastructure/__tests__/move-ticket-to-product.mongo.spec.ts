import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeCustomFieldFormDirectory, FakeOpenEscalationsReader, FakeProductExistenceDirectory, FakeProductIntakeDirectory, FakeProductMailboxDirectory, FakeTopicDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Some } from '../../../shared/kernel/result.js';
import { MoveTicketToProduct } from '../../application/move-ticket-to-product.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AttachmentSchema } from '../persistence/attachment.schema.js';
import type { AttachmentDoc } from '../persistence/attachment.schema.js';
import { CommonReplySchema } from '../persistence/common-reply.schema.js';
import type { CommonReplyDoc } from '../persistence/common-reply.schema.js';
import { EmailConversationSchema } from '../persistence/email-conversation.schema.js';
import type { EmailConversationDoc } from '../persistence/email-conversation.schema.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoAttachmentRepository } from '../persistence/mongo-attachment.repository.js';
import { MongoCommonReplyRepository } from '../persistence/mongo-common-reply.repository.js';
import { MongoEmailConversationRepository } from '../persistence/mongo-email-conversation.repository.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';

const FROM_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TO_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const FROM_DESK = '00000000-0000-7000-8000-0000000000b1';
const TO_DESK = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const TO_STATUS = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: FROM_PRODUCT, role: 'AGENT' }], teamIds: [FROM_DESK] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: FROM_PRODUCT, companyScope: false };
const REASON = 'Wrong product: billing';

/**
 * ADR-0095 §1, §9 against the real replica set: the move is ONE unit of work (a refusal late in it leaves nothing behind), and a ticket is moved at most once
 * (the origin's version and the unique key of a MOVE origin): the loser of a race answers the ticket of the winner.
 */
describe('MoveTicketToProduct on the real replica set', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let replies: Model<CommonReplyDoc>;
  let conversations: Model<EmailConversationDoc>;
  let outbox: Model<OutboxDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let attachments: MongoAttachmentRepository;
  let scheduler: InMemoryScheduler;
  let repository: MongoTicketRepository;
  let messages: MongoMessageRepository;
  let move: MoveTicketToProduct;
  let originId: string;
  let openOrigin: (sequence: number) => Promise<string>;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    replies = db.connection.model<CommonReplyDoc>('CommonReply', CommonReplySchema);
    conversations = db.connection.model<EmailConversationDoc>('EmailConversation', EmailConversationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await Promise.all([tickets.init(), messageDocs.init(), replies.init(), conversations.init(), outbox.init(), attachmentDocs.init()]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), messageDocs.deleteMany({}), replies.deleteMany({}), conversations.deleteMany({}), outbox.deleteMany({}), attachmentDocs.deleteMany({})]);
    const ids = new FakeIdGenerator();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-14T12:00:00.000Z')), ids);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer);
    messages = new MongoMessageRepository(scoped(messageDocs), writer);
    attachments = new MongoAttachmentRepository(scoped(attachmentDocs));
    scheduler = new InMemoryScheduler(ids);
    const products = new FakeProductExistenceDirectory();
    products.add(FROM_PRODUCT, TO_PRODUCT);
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: TO_PRODUCT, prefix: 'IBU', ownerTeamId: TO_DESK, statusId: TO_STATUS, workflowVersion: 1 });
    const mailboxes = new FakeProductMailboxDirectory();
    mailboxes.connect(TO_PRODUCT);
    move = new MoveTicketToProduct({
      tickets: repository,
      messages,
      conversations: new MongoEmailConversationRepository(scoped(conversations)),
      commonReplies: new MongoCommonReplyRepository(scoped(replies), writer),
      attachments,
      access: new TicketAccessPolicy(),
      products,
      intake,
      topics: new FakeTopicDirectory(),
      mailboxes,
      escalations: new FakeOpenEscalationsReader(),
      numbers: new InMemoryTicketNumberSequence(),
      scheduler,
      unitOfWork,
      contexts,
      sla: slaKeeper(),
      groups: new InMemoryGroupMembershipDirectory(),
      customFields: new FakeCustomFieldFormDirectory(),
    });

    openOrigin = async (sequence: number): Promise<string> => {
      const ctx = contexts.create({ actor: customer });
      const firstMessageId = ctx.nextId();
      const origin = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('ABC', sequence)),
            productId: FROM_PRODUCT,
            ownerTeamId: FROM_DESK,
            statusId: STATUS,
            workflowVersion: 1,
            source: 'WEB',
            contactId: JANE,
            contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
            firstMessageId,
            firstMessageBody: 'My invoice is wrong',
          },
          ctx,
        ),
      );
      expectOk(await repository.save(origin));
      const fileId = ctx.nextId();
      expectOk(await messages.save(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: origin.id, contactId: JANE, body: 'My invoice is wrong', attachmentIds: [fileId] }, ctx))));
      await attachments.add(
        expectOk(Attachment.received({ id: fileId, ticketId: origin.id, messageId: firstMessageId, contactId: JANE, filename: 'Factura.pdf', type: 'pdf', size: 10, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: ctx.now, derived: false }, AttachmentLimits.DEFAULTS)),
      );
      return origin.id;
    };
    originId = await openOrigin(77);
  });

  const counts = async () => [await tickets.countDocuments({}), await messageDocs.countDocuments({}), await outbox.countDocuments({}), await conversations.countDocuments({}), await attachmentDocs.countDocuments({})];

  it('writes the origin, the new ticket, the copies, both notes and the three events together, and reads back what it wrote', async () => {
    const moved = expectOk(await move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON }));
    expect(moved.created).toBe(true);
    const origin = (await repository.findById(originId)).unwrap();
    expect(origin.discardInfo()).toMatchObject({ reason: 'MOVED', movedToTicketId: moved.ticketId });
    expect((await repository.findById(moved.ticketId)).unwrap().origin).toEqual({ kind: 'MOVE', ticketId: originId });
    expect((await messages.findByTicket(moved.ticketId)).map((message) => message.copiedFrom?.ticketId ?? 'NOTE')).toEqual([originId, 'NOTE']);
    expect((await outbox.find({}).lean()).map((row) => row.type).sort()).toEqual(['ticketing.ticket-discarded', 'ticketing.ticket-moved-to-product', 'ticketing.ticket-opened', 'ticketing.ticket-opened'].sort());
    const [copied] = await messages.findByTicket(moved.ticketId);
    expect((await attachments.findByMessages([copied?.id ?? ''])).map((file) => file.toSnapshot())).toEqual([
      expect.objectContaining({ id: copied?.attachmentIds[0], ticketId: moved.ticketId, state: AttachmentState.COPYING, filename: 'Factura.pdf' }),
    ]);
  });

  it('rolls back the copies of the files with the move when its last write fails', async () => {
    const before = await counts();
    vi.spyOn(scheduler, 'schedule').mockRejectedValueOnce(new Error('The scheduler is down'));
    await expect(move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON })).rejects.toThrow('The scheduler is down');
    expect(await counts()).toEqual(before);
  });

  it('rolls back the whole move when a late write is refused: nothing of it stays', async () => {
    const before = await counts();
    const write = repository.save.bind(repository);
    let calls = 0;
    vi.spyOn(repository, 'save').mockImplementation(async (ticket) => {
      calls += 1;
      return calls === 2 ? Err(new ConcurrencyError('Ticket', ticket.id)) : write(ticket); // the origin, after the new ticket was written
    });
    const result = await move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON, expectedVersion: 1 });
    expect(result.isErr()).toBe(true);
    expect(await counts()).toEqual(before);
    expect((await repository.findById(originId)).unwrap().ticketState.type).toBe('PRODUCT');
  });

  it('lets a move that read the origin before the winner committed lose on the key of the move, roll back whole, and answer the ticket of the winner', async () => {
    const stale = (await repository.findById(originId)).unwrap().toSnapshot();
    const winner = expectOk(await move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON }));
    const after = await counts();
    vi.spyOn(repository, 'findById').mockImplementationOnce(() => Promise.resolve(Some(Ticket.fromSnapshot(stale)))); // the loser's first read; the later reads are real
    const loser = expectOk(await move.execute({ actor: ada, ticketId: originId, productId: TO_PRODUCT, reason: REASON }));
    expect(loser).toEqual({ ...winner, created: false });
    expect(await tickets.countDocuments({ 'origin.kind': 'MOVE' })).toBe(1);
    expect(await counts()).toEqual(after); // the loser left nothing behind
  });

  it('lets two agents move the same ticket at once: one new ticket between them, the same answer to both', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = await openOrigin(100 + round);
      const [a, b] = await Promise.all([
        move.execute({ actor: ada, ticketId: id, productId: TO_PRODUCT, reason: REASON }),
        move.execute({ actor: ada, ticketId: id, productId: TO_PRODUCT, reason: REASON }),
      ]);
      expect(expectOk(a).ticketId).toBe(expectOk(b).ticketId);
      expect([expectOk(a).created, expectOk(b).created].filter(Boolean)).toHaveLength(1);
      expect(await tickets.countDocuments({ 'origin.kind': 'MOVE', 'origin.ticketId': toBinary(id) })).toBe(1);
    }
  });
});
