import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeAliasDirectory, FakeBulletinDirectory, FakeContactDirectory, FakeCustomFieldFormDirectory, FakeProductIntakeDirectory, FakeTopicDirectory, FakeWidgetOriginDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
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
import { OpenTicket } from '../../application/open-ticket.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import { CustomFieldInvalidError } from '../../domain/ticketing.errors.js';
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
const INVOICE = '00000000-0000-7000-8000-0000000000f1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/**
 * ADR-0143 §3, §6 on the real replica set: a FILE value the opening refuses writes nothing, and a ticket that opens links its files to the first message and to the
 * field. The in-memory fakes have no transaction, so only here can «refused with nothing written» be seen.
 */
describe('opening a ticket with FILE fields on the real unit of work (MongoDB)', () => {
  let db: TestDatabase;
  let ticketDocs: Model<TicketDoc>;
  let messageDocs: Model<MessageDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let outbox: Model<OutboxDoc>;
  let attachments: MongoAttachmentRepository;
  let open: OpenTicket;
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();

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
    const messages = new MongoMessageRepository(scoped(messageDocs), writer);
    attachments = new MongoAttachmentRepository(scoped(attachmentDocs));
    const intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: PRODUCT, prefix: 'IBU', ownerTeamId: TEAM, statusId: NEW_STATUS, workflowVersion: 1 });
    const contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, email: 'jane@acme.example.com', displayName: 'Jane Doe' });
    const forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [aCustomField({ id: INVOICE, key: 'invoice', type: 'FILE', maxFiles: 2, accepts: ['PDF'] })]);
    open = new OpenTicket(tickets, messages, new InMemoryTicketNumberSequence(), intake, new FakeTopicDirectory(), contacts, unitOfWork, new DefaultDomainContextFactory(clock, ids), slaKeeper(), new FakeAliasDirectory(), new FakeWidgetOriginDirectory(), forms, new FakeBulletinDirectory(), {
      attachments,
      limits: AttachmentLimits.DEFAULTS,
    });
  });

  const uploaded = async (type: AttachmentType): Promise<string> => {
    const file = expectOk(
      Attachment.uploadByContact({ id: ids.next(), contactId: JANE, productId: PRODUCT, filename: 'boleta', type, size: 1024, sha256: 'a'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS),
    );
    await attachments.add(file);
    return file.id;
  };
  const rowOf = async (id: string) => (await attachments.findById(id)).unwrap().toSnapshot();

  it('refuses a wrong-category file with CUSTOM_FIELD_INVALID after linking the valid one, and rolls everything back: no ticket, no message, no event, both files still pending', async () => {
    const [pdf, png] = [await uploaded('pdf'), await uploaded('png')];
    expect(expectErr(await open.execute({ actor: customer, body: 'See the invoice', customFields: { invoice: [pdf, png] } }), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    expect(await ticketDocs.countDocuments()).toBe(0);
    expect(await messageDocs.countDocuments()).toBe(0);
    expect(await outbox.countDocuments()).toBe(0);
    for (const id of [pdf, png]) {
      expect(await rowOf(id)).toMatchObject({ state: AttachmentState.PENDING, messageId: null, ticketId: null });
      expect(await rowOf(id)).not.toHaveProperty('customFieldId');
    }
  });

  it('opens the ticket with a valid file linked to the first message and the field, in one commit', async () => {
    const pdf = await uploaded('pdf');
    const { ticketId } = expectOk(await open.execute({ actor: customer, body: 'See the invoice', customFields: { invoice: [pdf] } }));
    expect(await ticketDocs.countDocuments()).toBe(1);
    expect(await messageDocs.countDocuments()).toBe(1);
    expect(await rowOf(pdf)).toMatchObject({ state: AttachmentState.LINKED, ticketId, customFieldId: INVOICE });
  });
});
