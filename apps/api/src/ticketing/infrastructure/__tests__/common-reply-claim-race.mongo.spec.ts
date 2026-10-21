import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectOk } from '../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { MongoScheduler } from '../../../shared/infrastructure/scheduling/mongo-scheduler.js';
import { ScheduledTaskSchema } from '../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CancelCommonReply } from '../../application/cancel-common-reply.js';
import { CommonReplyHolds } from '../../application/common-reply-holds.js';
import { CommonReply } from '../../domain/common-reply.js';
import { Message } from '../../domain/message.js';
import { CommonReplySchema } from '../persistence/common-reply.schema.js';
import type { CommonReplyDoc } from '../persistence/common-reply.schema.js';
import { MessageSchema } from '../persistence/message.schema.js';
import type { MessageDoc } from '../persistence/message.schema.js';
import { MongoCommonReplyRepository } from '../persistence/mongo-common-reply.repository.js';
import { MongoMessageRepository } from '../persistence/mongo-message.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' };
const ticketOf = (n: number): string => `00000000-0000-7000-8000-${(0x1000 + n).toString(16).padStart(12, '0')}`;

/**
 * ADR-0076 §5 on the real replica set: the delivery's claim of a released reply and the undo of its common reply both write the record, so exactly one of
 * them wins. A claim after the undo is refused (the reply is withdrawn); an undo after the claim reports the reply as leaving, never as cancelled.
 */
describe('the claim of a held reply against the undo (MongoDB)', () => {
  let db: TestDatabase;
  let replyDocs: Model<CommonReplyDoc>;
  let messageDocs: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let tasks: Model<ScheduledTaskDoc>;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let replies: MongoCommonReplyRepository;
  let messages: MongoMessageRepository;
  let holds: CommonReplyHolds;
  let cancel: CancelCommonReply;

  beforeAll(async () => {
    db = await openTestDatabase();
    replyDocs = db.connection.model<CommonReplyDoc>('CommonReply', CommonReplySchema);
    messageDocs = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    tasks = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await Promise.all([replyDocs.init(), messageDocs.init(), outbox.init(), tasks.init()]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([replyDocs.deleteMany({}), messageDocs.deleteMany({}), outbox.deleteMany({}), tasks.deleteMany({})]);
    clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
    const ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    replies = new MongoCommonReplyRepository(scoped(replyDocs), writer);
    messages = new MongoMessageRepository(scoped(messageDocs), writer);
    const scheduler = new MongoScheduler(scoped(tasks), clock, ids);
    const logger = new FakeAppLogger();
    holds = new CommonReplyHolds({ replies, messages, scheduler, unitOfWork, logger });
    cancel = new CancelCommonReply({ replies, messages, scheduler, unitOfWork, clock, logger });
  });

  /** A common reply of `count` tickets, every reply written held and the record released, due now. */
  const released = async (count: number): Promise<{ id: string; replies: Message[] }> => {
    const ticketIds = Array.from({ length: count }, (_, n) => ticketOf(n + 1));
    const record = expectOk(
      CommonReply.request({ productId: PRODUCT, ownerTeamId: TEAM, group: { kind: 'RELATED', ticketId: ticketIds[0] as string }, sourceTicketId: ticketIds[0] as string, authorId: ADA, body: 'The outage is over', attachmentIds: [], ticketIds }, contexts.create({ actor: ada })),
    );
    const heldBy = { commonReplyId: record.id, until: new Date(clock.now().getTime() + 3_600_000) };
    const written: Message[] = [];
    for (const ticketId of ticketIds) {
      const message = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'The outage is over', signature: null, senderName: 'Ada', sendAt: heldBy.until, heldBy }, contexts.create({ actor: ada })));
      message.releaseAt(clock.now());
      expectOk(await messages.save(message));
      record.prepare(ticketId, message.id);
      written.push((await messages.findById(message.id)).unwrap());
    }
    record.release(clock.now(), clock.now());
    expectOk(await replies.save(record));
    return { id: record.id, replies: written };
  };
  const statusOf = async (messageId: string) => (await messages.findById(messageId)).unwrap().deliveryStatus;
  const ctx = () => contexts.create({ actor: system });

  it('refuses the claim when the undo commits between the decision and the claim: the reply is withdrawn, never sent', async () => {
    const { id, replies: [reply] } = await released(1);
    const decide = holds.decide.bind(holds);
    vi.spyOn(holds, 'decide').mockImplementationOnce(async (message, at) => {
      const decision = await decide(message, at);
      expect(decision).toEqual({ kind: 'SEND' }); // RELEASED when it decided
      expectOk(await cancel.execute({ actor: ada, commonReplyId: id })); // the undo lands now
      return decision;
    });
    const claim = await holds.claim(reply as Message, ctx());
    expect(claim.kind).toBe('WITHDRAWN');
    expect(await statusOf((reply as Message).id)).toBe('CANCELLED');
  });

  it('makes the undo and the claim race to one outcome: a claimed reply is reported leaving by the undo, an unclaimed one is withdrawn', async () => {
    for (let round = 0; round < 10; round += 1) {
      await Promise.all([replyDocs.deleteMany({}), messageDocs.deleteMany({}), tasks.deleteMany({})]);
      const { id, replies: [reply] } = await released(1);
      const [claim, undone] = await Promise.all([holds.claim(reply as Message, ctx()), cancel.execute({ actor: ada, commonReplyId: id })]);
      const view = expectOk(undone);
      const status = await statusOf((reply as Message).id);
      if (claim.kind === 'CLAIMED') {
        expect(status).toBe('SENDING');
        expect(view.tickets[0]?.deliveryStatus).toBe('SENDING'); // never answered as cancelled
      } else {
        expect(claim.kind).toBe('WITHDRAWN');
        expect(status).toBe('CANCELLED');
      }
    }
  });

  it('converges when 200 replies of one common reply are claimed at once (the conflicts on the record are retried)', async () => {
    const { replies: written } = await released(200);
    const claims = await Promise.all(written.map((reply) => holds.claim(reply, ctx())));
    expect(claims.every((claim) => claim.kind === 'CLAIMED')).toBe(true);
    expect(await messageDocs.countDocuments({ 'reply.status': 'SENDING' })).toBe(200);
  }, 60_000);
});
