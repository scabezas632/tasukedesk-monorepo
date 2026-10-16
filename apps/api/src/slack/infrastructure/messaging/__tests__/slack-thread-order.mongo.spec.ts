import { Logger } from '@nestjs/common';
import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { eventOf } from '../../../../shared/kernel/event-factory.js';
import type { IdGenerator } from '../../../../shared/kernel/id-generator.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TicketEventCounterSchema, TicketEventSequencer } from '../../../../shared/infrastructure/persistence/ticket-event-sequencer.js';
import type { TicketEventCounterDoc } from '../../../../shared/infrastructure/persistence/ticket-event-sequencer.js';
import { MongoScheduler } from '../../../../shared/infrastructure/scheduling/mongo-scheduler.js';
import { ScheduledTaskSchema, ScheduledTaskStatus } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import { ScheduledTaskHandlerRegistry } from '../../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { ScheduledTaskRunner, singleTaskStore } from '../../../../shared/infrastructure/scheduling/scheduled-task-runner.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import type { SlackThreadUpdate, ThreadOutcome } from '../../../application/post-slack-thread-update.js';
import { MongoSlackThreadOrder, SlackThreadCursorSchema } from '../../persistence/mongo-slack-thread-order.js';
import type { SlackThreadCursorDoc } from '../../persistence/mongo-slack-thread-order.js';
import { SlackThreadEventsHandler } from '../slack-thread-events.handler.js';
import { SLACK_THREAD_GAP_WAIT_MS, SlackThreadUpdateTaskHandler } from '../slack-thread-update.task-handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

/** Ids as one replica mints them: its own counter under a prefix, so that a replica's ids all sort after (or before) the other's. */
class ReplicaIds implements IdGenerator {
  private counter = 0;
  constructor(private readonly prefix: string) {}
  next(): string {
    this.counter += 1;
    return `00000000-0000-7000-8${this.prefix}00-${this.counter.toString(16).padStart(12, '0')}`;
  }
}

/**
 * D32, end to end over MongoDB: events of one ticket recorded by two API replicas (in the same millisecond, with ids that sort the other way round), consumed
 * by two consumers and posted by two scheduler runners, post in the order they were recorded.
 */
describe('the order of a ticket thread across replicas (D32)', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let counters: Model<TicketEventCounterDoc>;
  let tasks: Model<ScheduledTaskDoc>;
  let cursors: Model<SlackThreadCursorDoc>;
  const tenants = new TenantContext();
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  let uow: MongoTransactionRunner;
  let mapper: OutboxMapper;
  let posted: string[];
  let answer: (update: SlackThreadUpdate) => ThreadOutcome;
  let logs: string[];
  let connected: boolean;

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    counters = db.connection.model<TicketEventCounterDoc>('TicketEventCounter', TicketEventCounterSchema);
    tasks = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    cursors = db.connection.model<SlackThreadCursorDoc>('SlackThreadCursor', SlackThreadCursorSchema);
    await Promise.all([outbox.init(), counters.init(), tasks.init(), cursors.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    mapper = new OutboxMapper(schemas);
    uow = new MongoTransactionRunner(db.connection);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([outbox.deleteMany({}), counters.deleteMany({}), tasks.deleteMany({}), cursors.deleteMany({})]);
    clock.advance({ minutes: 10 });
    posted = [];
    answer = () => ({ kind: 'DONE' });
    connected = true;
    logs = [];
    for (const level of ['error', 'warn', 'log', 'debug'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(' ')));
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** One API replica: its own ids, its own writer, consumer and runner, over the same database. */
  const replica = (prefix: string, workerId: string) => {
    const ids = new ReplicaIds(prefix);
    const writer = new AggregateWriter(uow, outbox, mapper, tenants, new TicketEventSequencer(new TenantScopedCollection(counters, tenants)));
    const order = new MongoSlackThreadOrder(new TenantScopedCollection(cursors, tenants));
    const scheduler = new MongoScheduler(new TenantScopedCollection(tasks, tenants), clock, ids);
    const consumer = new SlackThreadEventsHandler(scheduler, () => connected, order);
    const registry = new ScheduledTaskHandlerRegistry();
    const post = {
      execute: (update: SlackThreadUpdate) => {
        const outcome = answer(update);
        if (outcome.kind === 'DONE') posted.push('messageId' in update ? `${update.kind}:${update.messageId}` : update.kind);
        return Promise.resolve(outcome);
      },
    };
    registry.register(new SlackThreadUpdateTaskHandler(post, order, clock));
    const runner = new ScheduledTaskRunner(singleTaskStore(tasks), registry, tenants, clock, { pollIntervalMs: 10, concurrency: 2, leaseMs: 60_000, heartbeatMs: 60_000, shutdownGraceMs: 1000 }, { workerId });
    const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    return {
      /** Records one ticketing event of the ticket, as a use case on this replica does. */
      record: (type: string, payload: Record<string, unknown>) =>
        tenants.run(TEST_TENANT_ID, () => writer.record([eventOf(type, { type: 'Ticket', id: TICKET, productId: PRODUCT }, payload, ctx())])),
      /** Consumes one event inside its inbox transaction, as the dispatcher of this replica does. */
      consume: (event: EventEnvelope) =>
        tenants.run(TEST_TENANT_ID, () =>
          uow.run(async () => {
            await consumer.handle(event);
            return Ok(undefined);
          }),
        ),
      runDue: () => runner.runDue(),
    };
  };
  const assigned = () => ({ ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT });
  const note = (messageId: string) => ({ ticketId: TICKET, productId: PRODUCT, messageId, visibility: 'INTERNAL' });
  const MESSAGE_1 = '00000000-0000-7000-8000-0000000000d1';
  const MESSAGE_2 = '00000000-0000-7000-8000-0000000000d2';
  /** The recorded events, in the order the dispatcher claims them: by id. */
  const byId = async (): Promise<EventEnvelope[]> => (await outbox.find().sort({ _id: 1 }).lean<OutboxDoc[]>()).map((doc) => mapper.toEnvelope(doc));
  const numberOf = (event: EventEnvelope): number | undefined => event.ticketSequence?.[TICKET];
  const bothRun = async (a: { runDue(): Promise<number> }, b: { runDue(): Promise<number> }) => {
    await Promise.all([a.runDue(), b.runDue()]);
  };

  it('posts the updates in the order they were recorded, although the later one has the smaller id and is consumed first', async () => {
    const podA = replica('f', 'pod-a');
    const podB = replica('0', 'pod-b');
    await podA.record('ticketing.ticket-assigned', assigned()); // recorded first, in the same millisecond, with an id that sorts last
    await podB.record('ticketing.internal-note-added', note(MESSAGE_1));
    const [noteEvent, assignedEvent] = await byId();
    expect([noteEvent?.type, assignedEvent?.type]).toEqual(['ticketing.internal-note-added', 'ticketing.ticket-assigned']);
    expect([numberOf(assignedEvent!), numberOf(noteEvent!)]).toEqual([1, 2]);

    await podB.consume(noteEvent!);
    await bothRun(podA, podB);
    expect(posted).toEqual([]); // number 2 waits for number 1, which no consumer has seen yet

    await podA.consume(assignedEvent!);
    clock.advance({ seconds: 2 });
    await bothRun(podA, podB);
    await bothRun(podA, podB);

    expect(posted).toEqual(['ASSIGNED', `INTERNAL_NOTE:${MESSAGE_1}`]);
  });

  it('keeps a higher number waiting while a lower one scheduled after it has not posted', async () => {
    const podA = replica('f', 'pod-a');
    const podB = replica('0', 'pod-b');
    await podA.record('ticketing.internal-note-added', note(MESSAGE_1));
    await podB.record('ticketing.internal-note-added', note(MESSAGE_2));
    const [second, first] = await byId();
    await podB.consume(second!);
    await podA.consume(first!);
    let slackBusy = true; // Slack asks the first post to wait (429): nothing after it may overtake it
    answer = (update) => (slackBusy && 'messageId' in update && update.messageId === MESSAGE_1 ? { kind: 'WAIT', until: new Date(clock.now().getTime() + 5_000) } : { kind: 'DONE' });

    await bothRun(podA, podB);
    expect(posted).toEqual([]);

    slackBusy = false;
    clock.advance({ seconds: 5 });
    await bothRun(podA, podB);
    await bothRun(podA, podB);

    expect(posted).toEqual([`INTERNAL_NOTE:${MESSAGE_1}`, `INTERNAL_NOTE:${MESSAGE_2}`]);
  });

  it('does not wait for a number that posts nothing to Slack', async () => {
    const pod = replica('1', 'pod-a');
    connected = false; // number 1 happens while Slack is not connected: acknowledged, nothing to post
    await pod.record('ticketing.ticket-assigned', assigned());
    await pod.consume((await byId())[0]!);
    connected = true;
    await pod.record('ticketing.internal-note-added', note(MESSAGE_1));
    await pod.consume((await byId())[1]!);

    await pod.runDue();

    expect(posted).toEqual([`INTERNAL_NOTE:${MESSAGE_1}`]);
    expect(await tasks.countDocuments({ status: ScheduledTaskStatus.PENDING })).toBe(0);
  });

  it('keeps order after a backlog longer than the bound: the wait counts from the first pause of the post, not from when its event was recorded', async () => {
    const podA = replica('f', 'pod-a');
    const podB = replica('0', 'pod-b');
    await podA.record('ticketing.internal-note-added', note(MESSAGE_1));
    await podB.record('ticketing.internal-note-added', note(MESSAGE_2));
    const [second, first] = await byId();
    clock.advance({ milliseconds: 3 * SLACK_THREAD_GAP_WAIT_MS }); // the consumers fell behind: both events are older than the bound when they arrive

    await podB.consume(second!);
    await bothRun(podA, podB);
    expect(posted).toEqual([]); // number 1 is still on its way: number 2 waits

    clock.advance({ milliseconds: SLACK_THREAD_GAP_WAIT_MS / 2 });
    await podA.consume(first!);
    await bothRun(podA, podB);
    clock.advance({ seconds: 2 });
    await bothRun(podA, podB);

    expect(posted).toEqual([`INTERNAL_NOTE:${MESSAGE_1}`, `INTERNAL_NOTE:${MESSAGE_2}`]);
    expect(logs.some((line) => line.startsWith('slack_thread_gap_released'))).toBe(false);
  });

  it('stops waiting for a number that never reaches the thread after a bounded wait, logs ids only, and the next ones do not wait again', async () => {
    const pod = replica('1', 'pod-a');
    await pod.record('ticketing.ticket-assigned', assigned()); // number 1: its event is lost before the consumer (it never reaches the thread)
    await pod.record('ticketing.internal-note-added', note(MESSAGE_1));
    await pod.consume((await byId())[1]!);

    await pod.runDue();
    clock.advance({ milliseconds: SLACK_THREAD_GAP_WAIT_MS - 1_000 });
    await pod.runDue();
    expect(posted).toEqual([]);
    const [waiting] = await tasks.find({ status: ScheduledTaskStatus.PENDING }).lean<ScheduledTaskDoc[]>();
    expect(waiting?.attempts).toBe(0); // waiting spends no attempt

    clock.advance({ seconds: 2 });
    await pod.runDue();
    expect(posted).toEqual([`INTERNAL_NOTE:${MESSAGE_1}`]);
    expect(logs).toContainEqual(expect.stringMatching(new RegExp(`^slack_thread_gap_released taskId=\\S+ ticketId=${TICKET} number=2 settledThrough=0$`)));

    await pod.record('ticketing.internal-note-added', note(MESSAGE_2));
    await pod.consume((await byId())[2]!);
    await pod.runDue();
    expect(posted).toEqual([`INTERNAL_NOTE:${MESSAGE_1}`, `INTERNAL_NOTE:${MESSAGE_2}`]);
  });
});
