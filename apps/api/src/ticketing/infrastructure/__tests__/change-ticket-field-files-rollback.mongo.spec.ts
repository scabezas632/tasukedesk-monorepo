import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeAliasDirectory, FakeBulletinDirectory, FakeContactDirectory, FakeCustomFieldFormDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeTopicDirectory, FakeWidgetOriginDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { ChangeMyTicketCustomFields, ChangeTicketCustomFields } from '../../application/change-ticket-custom-fields.js';
import { OpenTicket } from '../../application/open-ticket.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { StoredAttachmentSnapshot } from '../../domain/attachment.js';
import { Message } from '../../domain/message.js';
import { AttachmentNotAvailableError } from '../../domain/ticketing.errors.js';
import { AttachmentSchema } from '../persistence/attachment.schema.js';
import type { AttachmentDoc } from '../persistence/attachment.schema.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoAttachmentRepository } from '../persistence/mongo-attachment.repository.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { MongoTicketRepository } from '../persistence/mongo-ticket.repository.js';
import { TicketSchema } from '../persistence/ticket.schema.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const INVOICE = '00000000-0000-7000-8000-0000000000f1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };

/** A real attachment repository whose field write of one chosen file finds the row no longer qualifying (the conditional update matches nothing), as a concurrent change would leave it. */
class FailingFieldWrite extends MongoAttachmentRepository {
  failFor = new Set<string>();
  override async link(attachment: Attachment): Promise<boolean> {
    return this.failFor.has(attachment.id) ? false : super.link(attachment);
  }
  override async putInField(attachmentId: string, customFieldId: string): Promise<boolean> {
    return this.failFor.has(attachmentId) ? false : super.putInField(attachmentId, customFieldId);
  }
}

/**
 * ADR-0143 §7, §8 on the real replica set: when the row write of a FILE value fails after the ticket was saved (the second file stopped qualifying between the plan and
 * the write, the first one was already written), the change is refused and the ticket, its outbox and every attachment row stay exactly as they were.
 */
describe('changing the files of a FILE field on the real unit of work (MongoDB)', () => {
  let db: TestDatabase;
  let ticketDocs: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let outbox: Model<OutboxDoc>;
  let attachments: FailingFieldWrite;
  let messages: MongoMessageRepository;
  let byCustomer: ChangeMyTicketCustomFields;
  let byAgent: ChangeTicketCustomFields;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeAll(async () => {
    db = await openTestDatabase();
    ticketDocs = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([ticketDocs.init(), messageDocs.init(), attachmentDocs.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([ticketDocs.deleteMany({}), messageDocs.deleteMany({}), attachmentDocs.deleteMany({}), outbox.deleteMany({})]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    const tickets = new MongoTicketRepository(scoped(ticketDocs), writer);
    messages = new MongoMessageRepository(scoped(messageDocs), writer);
    attachments = new FailingFieldWrite(scoped(attachmentDocs));
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, email: 'jane@acme.example.com', displayName: 'Jane Doe' });
    const forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [aCustomField({ id: INVOICE, key: 'invoice', type: 'FILE', maxFiles: 5 })]);
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.OPEN);
    const files = { attachments, limits: AttachmentLimits.DEFAULTS };
    const open = new OpenTicket(tickets, messages, new InMemoryTicketNumberSequence(), intake, new FakeTopicDirectory(), contacts, unitOfWork, contexts, slaKeeper(), new FakeAliasDirectory(), new FakeWidgetOriginDirectory(), forms, new FakeBulletinDirectory(), files);
    ticketId = expectOk(await open.execute({ actor: customer, body: 'My invoice' })).ticketId;
    byCustomer = new ChangeMyTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), unitOfWork, contexts, undefined, files);
    byAgent = new ChangeTicketCustomFields(tickets, statuses, forms, new TicketAccessPolicy(), unitOfWork, contexts, files, messages);
  });

  const pending = async (): Promise<string> => {
    const file = expectOk(Attachment.uploadByContact({ id: ids.next(), contactId: JANE, productId: PRODUCT, filename: 'boleta', type: 'pdf', size: 1024, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
    await attachments.add(file);
    return file.id;
  };
  const inConversation = async (): Promise<string> => {
    const message = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Here is the photo' }, contexts.create({ actor: customer })));
    expectOk(await messages.save(message));
    const base = expectOk(Attachment.uploadByContact({ id: ids.next(), contactId: JANE, productId: PRODUCT, filename: 'foto', type: 'pdf', size: 1024, sha256: 'b'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS)).toSnapshot() as StoredAttachmentSnapshot;
    const file = Attachment.fromSnapshot({ ...base, state: AttachmentState.LINKED, ticketId, messageId: message.id });
    await attachments.add(file);
    return file.id;
  };
  /** Everything the change may write, as stored: the ticket document, the outbox and the attachment rows. */
  const stored = async () => ({
    tickets: await ticketDocs.find({}).sort({ _id: 1 }).lean(),
    outbox: await outbox.find({}).sort({ _id: 1 }).lean(),
    attachments: await attachmentDocs.find({}).sort({ _id: 1 }).lean(),
  });

  it('rolls back the ticket value, its version, the events and the first row when the customer\'s second pending upload no longer qualifies', async () => {
    const [first, second] = [await pending(), await pending()];
    await outbox.deleteMany({}); // what opening left is not what this change writes
    const before = await stored();
    attachments.failFor.add(second);
    expectErr(await byCustomer.execute({ actor: customer, ticketId, values: { invoice: [first, second] } }), AttachmentNotAvailableError);
    expect(await stored()).toEqual(before);
    expect(before.tickets[0]?.customFields ?? []).toEqual([]);
  });

  it('rolls back the ticket value, its version, the events and the first row when the second conversation file the agent assigns no longer qualifies', async () => {
    const [first, second] = [await inConversation(), await inConversation()];
    await outbox.deleteMany({});
    const before = await stored();
    attachments.failFor.add(second);
    expectErr(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [first, second] } }), AttachmentNotAvailableError);
    expect(await stored()).toEqual(before);
  });

  it('commits the same changes together once every row still qualifies (the control of the two rollbacks above)', async () => {
    const [first, second] = [await inConversation(), await inConversation()];
    await outbox.deleteMany({});
    expect(expectOk(await byAgent.execute({ actor: agent, ticketId, values: { invoice: [first, second] } })).changed).toBe(true);
    expect((await ticketDocs.findOne({}).lean())?.customFields).toHaveLength(1);
    expect(await outbox.countDocuments()).toBe(1);
    expect((await attachments.findByIds([first, second])).map((row) => row.customFieldId)).toEqual([INVOICE, INVOICE]);
  });
});
