import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { expectErr } from '../../../../test/support/result.js';
import { scoped } from '../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import { MongoScheduler } from '../../../shared/infrastructure/scheduling/mongo-scheduler.js';
import { ScheduledTaskSchema } from '../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import type { ScheduledTaskDoc } from '../../../shared/infrastructure/scheduling/scheduled-task.schema.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { ada, CommonReplyWorld, SECRET_BODY } from '../../application/__tests__/common-reply.world.js';
import { SendCommonReply } from '../../application/send-common-reply.js';
import { CommonReplySchema } from '../persistence/common-reply.schema.js';
import type { CommonReplyDoc } from '../persistence/common-reply.schema.js';
import { MongoCommonReplyRepository } from '../persistence/mongo-common-reply.repository.js';

/** ADR-0076 §4: the record, its event and the fan-out task commit together or not at all, on the real store. */
describe('SendCommonReply in one transaction (MongoDB)', () => {
  let db: TestDatabase;
  let replies: Model<CommonReplyDoc>;
  let outbox: Model<OutboxDoc>;
  let tasks: Model<ScheduledTaskDoc>;
  let world: CommonReplyWorld;
  let tickets: string[];

  beforeAll(async () => {
    db = await openTestDatabase();
    replies = db.connection.model<CommonReplyDoc>('CommonReply', CommonReplySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    tasks = db.connection.model<ScheduledTaskDoc>('ScheduledTask', ScheduledTaskSchema);
    await Promise.all([replies.init(), outbox.init(), tasks.init()]);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([replies.deleteMany({}), outbox.deleteMany({}), tasks.deleteMany({})]);
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, tickets[1] as string);
  });

  const sendWith = (change: (deps: { repository: MongoCommonReplyRepository; scheduler: MongoScheduler }) => void) => {
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection);
    const repository = new MongoCommonReplyRepository(scoped(replies), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)));
    const scheduler = new MongoScheduler(scoped(tasks), world.clock, world.ids);
    change({ repository, scheduler });
    return new SendCommonReply({ ...world.sendDeps, replies: repository, scheduler, unitOfWork }).execute({ actor: ada, bodyFormat: 'MARKDOWN', group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY });
  };
  const nothingWritten = async () => expect([await replies.countDocuments(), await outbox.countDocuments(), await tasks.countDocuments()]).toEqual([0, 0, 0]);

  it('writes the record, its event and the fan-out task when all goes well', async () => {
    await sendWith(() => undefined);
    expect([await replies.countDocuments(), await outbox.countDocuments(), await tasks.countDocuments()]).toEqual([1, 1, 1]);
  });

  it('leaves no record and no event when the scheduler fails after the record was saved', async () => {
    await expect(
      sendWith(({ scheduler }) => {
        scheduler.schedule = () => Promise.reject(new Error('the scheduler went away'));
      }),
    ).rejects.toThrow('the scheduler went away');
    await nothingWritten();
  });

  it('leaves no record and no task when the save fails', async () => {
    let scheduled = 0;
    const result = await sendWith(({ repository, scheduler }) => {
      repository.save = (reply) => Promise.resolve(Err(new ConcurrencyError('CommonReply', reply.id)));
      const schedule = scheduler.schedule.bind(scheduler);
      scheduler.schedule = (task) => ((scheduled += 1), schedule(task));
    });
    expectErr(result, ConcurrencyError);
    expect(scheduled).toBe(0);
    await nothingWritten();
  });
});
