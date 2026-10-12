import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoScheduler } from '../../../../shared/infrastructure/scheduling/mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../../../../shared/infrastructure/scheduling/scheduled-task-runner.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DeliverReply } from '../../../application/deliver-reply.js';
import { deliveryTaskOf } from '../../../application/reply-delivery-task.js';
import { Message } from '../../../domain/message.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { DeliverReplyTaskHandler } from '../deliver-reply.task-handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

/**
 * The delivery of a reply on the real scheduler runner and task store (ADR-0006, ADR-0048 §9): how its attempts are counted. A channel that is unavailable
 * pauses the delivery and gives the attempt back, however long it lasts; only failed sends count toward the four attempts.
 */
describe('a reply delivered by the scheduler runner', () => {
  let db: TestDatabase;
  let model: Model<ScheduledTaskDoc>;
  let scheduler: MongoScheduler;
  let messages: InMemoryMessageRepository;
  let tickets: InMemoryTicketRepository;
  let channel: FakeCustomerReplyChannel;
  let runner: ScheduledTaskRunner;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await model.init();
    scheduler = new MongoScheduler(new TenantScopedCollection(model, testTenants), clock, ids);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await model.deleteMany({});
    clock.advance({ minutes: 10 });
    messages = new InMemoryMessageRepository();
    tickets = new InMemoryTicketRepository();
    channel = new FakeCustomerReplyChannel();
    const registry = new ScheduledTaskHandlerRegistry();
    registry.register(new DeliverReplyTaskHandler(new DeliverReply({ tickets, messages, channel, contexts, logger: new FakeAppLogger() })));
    runner = new ScheduledTaskRunner(singleTaskStore(model), registry, testTenants, clock, { pollIntervalMs: 10, concurrency: 1, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 1000 }, { workerId: 'w-1' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An e-mail ticket with a reply due now, and its delivery task in the store. */
  const replyDueNow = async (): Promise<{ messageId: string; taskId: string }> => {
    const actor = { type: 'CONTACT' as const, tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
    const ticket = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', 1)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane', email: 'jane@acme.example.test', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Help' },
        contexts.create({ actor }),
      ),
    );
    expectOk(await tickets.save(ticket));
    const reply = expectOk(Message.scheduleReply({ ticketId: ticket.id, productId: PRODUCT, agentId: ADA, body: 'Done', signature: null, senderName: 'Ada', sendAt: clock.now() }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await messages.save(reply));
    const task = await testTenants.run(TEST_TENANT_ID, () => scheduler.schedule(deliveryTaskOf(reply.id, clock.now())));
    return { messageId: reply.id, taskId: task.id };
  };
  const taskOf = async (taskId: string) => (await model.findById(toBinary(taskId)).lean<ScheduledTaskDoc>())!;
  const runWhenDue = async (taskId: string): Promise<void> => {
    clock.advance({ milliseconds: Math.max(0, (await taskOf(taskId)).runAt.getTime() - clock.now().getTime()) });
    expect(await runner.runDue()).toBe(1);
  };

  it('pauses on an unavailable channel without spending attempts, however many times, and still delivers once it is back', async () => {
    const { messageId, taskId } = await replyDueNow();
    channel.answer(...Array.from({ length: 8 }, () => ({ kind: 'UNAVAILABLE' as const })), { kind: 'SENT' });

    for (let pause = 0; pause < 8; pause += 1) {
      await runWhenDue(taskId);
      expect(await taskOf(taskId)).toMatchObject({ status: ScheduledTaskStatus.PENDING, attempts: 0 });
    }
    await runWhenDue(taskId);

    expect(await taskOf(taskId)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED, attempts: 1 });
    expect((await messages.findById(messageId)).unwrap().deliveryStatus).toBe('SENT');
    expect(channel.handed.at(-1)?.previousAttemptUncertain).toBe(true);
  });

  it('counts only the failed sends around the pauses: the fourth failure fails the reply, the pauses in between do not', async () => {
    const { messageId, taskId } = await replyDueNow();
    const failure = { kind: 'TRANSIENT_FAILURE' as const };
    const pause = { kind: 'UNAVAILABLE' as const };
    channel.answer(failure, pause, pause, failure, pause, failure, pause, pause, pause, failure);

    for (let run = 0; run < 10; run += 1) await runWhenDue(taskId);

    expect(await taskOf(taskId)).toMatchObject({ status: ScheduledTaskStatus.COMPLETED });
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    expect(channel.handed).toHaveLength(10);
  });
});
