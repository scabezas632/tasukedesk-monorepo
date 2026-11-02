import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { ada, ADA, CommonReplyWorld, PRODUCT, SECRET_BODY } from '../../application/__tests__/common-reply.world.js';
import { ReplyToCustomer } from '../../application/reply-to-customer.js';
import { RunCommonReply } from '../../application/run-common-reply.js';
import { SendCommonReply } from '../../application/send-common-reply.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { AttachmentTooLargeError } from '../../domain/ticketing.errors.js';
import { AttachmentSchema } from '../persistence/attachment.schema.js';
import type { AttachmentDoc } from '../persistence/attachment.schema.js';
import { CommonReplySchema } from '../persistence/common-reply.schema.js';
import type { CommonReplyDoc } from '../persistence/common-reply.schema.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoAttachmentRepository } from '../persistence/mongo-attachment.repository.js';
import { MongoCommonReplyRepository } from '../persistence/mongo-common-reply.repository.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';

const LOGO = '00000000-0000-7000-8000-00000000f001';
/** Small limits, so the file fits on its own (a copy checks that first) and only the signature pushes the reply over its total. */
const FILE_BYTES = 1024;
const limits = { ...AttachmentLimits.DEFAULTS, maxFileBytes: FILE_BYTES, maxOutboundMessageBytes: FILE_BYTES };

/**
 * ADR-0049 §2, ADR-0087 §7 on the real replica set: an `Err` of the total rolls back what the reply wrote before it. The in-memory fakes have no transaction, so
 * only here can the claim «refused with nothing written» be seen: no reply on the ticket, and the file still pending and reusable by a corrected reply.
 */
describe('a reply over the size limit writes nothing (MongoDB)', () => {
  let db: TestDatabase;
  let messageDocs: Model<MessageDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let replyDocs: Model<CommonReplyDoc>;
  let outbox: Model<OutboxDoc>;
  let world: CommonReplyWorld;
  let messages: MongoMessageRepository;
  let attachments: MongoAttachmentRepository;
  let replies: MongoCommonReplyRepository;
  let unitOfWork: MongoTransactionRunner;

  beforeAll(async () => {
    db = await openTestDatabase();
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    replyDocs = db.connection.model<CommonReplyDoc>('CommonReply', CommonReplySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([messageDocs.init(), attachmentDocs.init(), replyDocs.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([messageDocs.deleteMany({}), attachmentDocs.deleteMany({}), replyDocs.deleteMany({}), outbox.deleteMany({})]);
    world = new CommonReplyWorld();
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    messages = new MongoMessageRepository(scoped(messageDocs), writer);
    attachments = new MongoAttachmentRepository(scoped(attachmentDocs));
    replies = new MongoCommonReplyRepository(scoped(replyDocs), writer);
  });

  const replyToCustomer = (): ReplyToCustomer => {
    const { tickets, statuses, access, settings, teams, agents, scheduler, contexts } = world;
    return new ReplyToCustomer({ tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork, contexts, attachments, limits });
  };
  /** A pending upload of Ada on `ticketId`, its row in the real store. */
  const upload = async (ticketId: string): Promise<string> => {
    const id = world.ids.next();
    const stored = await world.store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [new Uint8Array(FILE_BYTES).fill(7)], { contentType: 'application/pdf' });
    await attachments.add(expectOk(Attachment.upload({ id, ticketId, agentId: ADA, filename: 'status-report.pdf', type: 'pdf', size: FILE_BYTES, sha256: stored.sha256, scanStatus: ScanStatus.CLEAN, uploadedAt: world.clock.now() }, limits)));
    return id;
  };
  const signedWith = (logoBytes: number): void => {
    world.settings.set(PRODUCT, 'Acme Billing', { signature: `![Acme](attachment:${LOGO})`, signatureFiles: [{ id: LOGO, size: logoBytes }] });
  };
  const stateOf = async (attachmentId: string) => (await attachments.findById(attachmentId)).unwrap().toSnapshot().state;

  it('refuses a reply over the limit: no reply on the ticket, and the file stays pending for a corrected reply', async () => {
    const ticket = await world.ticket();
    signedWith(1);
    const file = await upload(ticket);
    const command = { actor: ada, ticketId: ticket, body: 'Attached', bodyFormat: 'MARKDOWN' as const, attachmentIds: [file] };

    expectErr(await replyToCustomer().execute(command), AttachmentTooLargeError);

    expect(await messages.findByTicket(ticket)).toEqual([]);
    expect(await stateOf(file)).toBe(AttachmentState.PENDING);
    expect(await outbox.countDocuments()).toBe(0);

    world.settings.set(PRODUCT, 'Acme Billing', { signature: null });
    const { messageId } = expectOk(await replyToCustomer().execute(command));
    expect((await attachments.findById(file)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, messageId });
  });

  it('skips a ticket of a common reply over the limit: no reply on it, and its copy stays pending', async () => {
    const [origin, other] = [await world.ticket(), await world.ticket()] as [string, string];
    await world.relate(origin, other);
    const file = await upload(origin);
    const send = new SendCommonReply({ ...world.sendDeps, attachments, limits, replies, unitOfWork });
    const { commonReplyId } = expectOk(await send.execute({ actor: ada, group: { kind: 'RELATED', ticketId: origin }, ticketIds: [other], body: SECRET_BODY, bodyFormat: 'MARKDOWN', attachmentIds: [file] }));
    signedWith(1); // the signature grew after the request: only the fan-out can see it

    await new RunCommonReply({ ...world.runDeps(replyToCustomer()), messages, attachments, limits, replies, unitOfWork }).execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing: false });

    const [ticket] = (await replies.findById(commonReplyId)).unwrap().toSnapshot().tickets;
    expect(ticket?.result).toEqual({ status: 'SKIPPED', code: 'ATTACHMENT_TOO_LARGE' });
    expect(await messages.findByTicket(other)).toEqual([]);
    expect(await stateOf(ticket?.attachmentIds[0] as string)).toBe(AttachmentState.PENDING);
  });
});
