import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Message } from '../../domain/message.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';
import { UnsentReplySignatureFilesReader } from '../unsent-reply-signature-files.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const fileOf = (n: number): string => `00000000-0000-7000-8000-0000000000f${String(n)}`;
const signed = (n: number): string => `Ada ![Acme](attachment:${fileOf(n)})`;

/** Decision D3 on the real store: which signature files the replies not yet sent show, in the organization of the context, through their partial index. */
describe('UnsentReplySignatureFilesReader (MongoDB)', () => {
  let db: TestDatabase;
  let docs: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let messages: MongoMessageRepository;
  let reader: UnsentReplySignatureFilesReader;
  const clock = new FakeClock(new Date('2026-11-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    messages = new MongoMessageRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new UnsentReplySignatureFilesReader(scoped(docs));
  });

  const reply = (n: number, overrides: { bodyFormat?: 'PLAIN' | 'MARKDOWN'; held?: boolean } = {}): Message =>
    expectOk(
      Message.scheduleReply(
        {
          ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Hola', bodyFormat: overrides.bodyFormat ?? 'MARKDOWN', signature: signed(n), senderName: 'Ada', sendAt: clock.now(),
          ...(overrides.held === true ? { heldBy: { commonReplyId: fileOf(9), until: clock.now() } } : {}),
        },
        ctx(),
      ),
    );

  it('answers the images of a scheduled, a held and a sending reply', async () => {
    const sending = reply(3);
    expectOk(sending.startSending());
    for (const message of [reply(1), reply(2, { held: true }), sending]) expectOk(await messages.save(message));

    expect(await reader.filesInUnsentReplies()).toEqual(new Set([fileOf(1), fileOf(2), fileOf(3)]));
  });

  it('leaves out a reply sent, failed or cancelled, and a PLAIN one, whose signature holds no image', async () => {
    const sent = reply(1);
    expectOk(sent.startSending());
    expectOk(sent.markDelivered(ctx()));
    const failed = reply(2);
    expectOk(failed.startSending());
    expectOk(failed.markFailed('MESSAGE_REJECTED', ctx()));
    const cancelled = reply(3);
    expectOk(cancelled.cancelDelivery(AGENT, ctx()));
    for (const message of [sent, failed, cancelled, reply(4, { bodyFormat: 'PLAIN' })]) expectOk(await messages.save(message));

    expect(await reader.filesInUnsentReplies()).toEqual(new Set());
  });

  it('never answers the replies of another organization', async () => {
    expectOk(await messages.save(reply(1)));

    expect(await inTenant(OTHER_TENANT_ID, () => reader.filesInUnsentReplies())).toEqual(new Set());
  });

  it('reads through the partial index of the unsent replies', async () => {
    expectOk(await messages.save(reply(1)));
    const filter = { tenantId: (await docs.collection.findOne({}))?.['tenantId'], 'reply.status': { $in: ['SCHEDULED', 'SENDING'] }, bodyFormat: 'MARKDOWN', 'pii.signature': { $type: 'string' } };

    const plan = JSON.stringify(await docs.collection.find(filter as never).explain('queryPlanner'));

    expect(plan).toContain('tenantId_1_reply.status_1');
  });
});
