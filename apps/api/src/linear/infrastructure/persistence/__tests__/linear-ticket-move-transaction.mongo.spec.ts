import { linearEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { Scheduler } from '../../../../shared/application/scheduler.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { InboxSchema } from '../../../../shared/infrastructure/persistence/inbox.schema.js';
import type { InboxDoc } from '../../../../shared/infrastructure/persistence/inbox.schema.js';
import { MongoInbox } from '../../../../shared/infrastructure/persistence/mongo-inbox.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DetachLinearIssue } from '../../../application/end-linear-issue-sync.js';
import { LinearTicketIssue } from '../../../domain/linear-ticket-issue.js';
import { LinearTicketMovedHandler, POST_LINEAR_MOVE_NOTICE_TASK } from '../../messaging/linear-ticket-move.handlers.js';
import { LinearTicketIssueSchema } from '../linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from '../linear-ticket-issue.schema.js';
import { MongoLinearTicketIssueRepository } from '../mongo-linear-ticket-issue.repository.js';

const FROM = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const AT = new Date('2026-11-29T12:00:00.000Z');
const event: EventEnvelope = {
  id: '00000000-0000-7000-8000-0000000000ee',
  type: 'ticketing.ticket-moved-to-product',
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'Ticket',
  aggregateId: '00000000-0000-7000-8000-0000000000c2',
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: '00000000-0000-7000-8000-0000000000a2',
  actor: { type: 'AGENT', id: 'agent-1' },
  correlationId: 'corr-1',
  causationId: 'cause-1',
  payload: {
    fromTicketId: FROM,
    toTicketId: '00000000-0000-7000-8000-0000000000c2',
    fromProductId: PRODUCT,
    toProductId: '00000000-0000-7000-8000-0000000000a2',
    fromNoteId: '00000000-0000-7000-8000-0000000000f1',
    toNoteId: '00000000-0000-7000-8000-0000000000f2',
  },
};

/** A scheduler that fails its first call, as a store that times out would, then schedules. */
class FailingOnceScheduler extends InMemoryScheduler {
  failures = 1;
  override schedule(task: Parameters<Scheduler['schedule']>[0]): ReturnType<Scheduler['schedule']> {
    if (this.failures > 0) {
      this.failures -= 1;
      return Promise.reject(new Error('scheduler unavailable'));
    }
    return super.schedule(task);
  }
}

/**
 * t8d (ADR-0124 §8) on the real replica set: the detach of a moved ticket's link (its own unit of work, nested) and the scheduling of the issue's last
 * comment join the consumer's inbox transaction. A schedule that fails rolls the detach back with the inbox row, so the redelivered event detaches again and
 * the last comment is scheduled: it is never lost behind an ALREADY_DETACHED.
 */
describe('a moved ticket: its detach and its last comment in the inbox transaction (LinearTicketMovedHandler, MongoDB)', () => {
  let db: TestDatabase;
  let issueDocs: Model<LinearTicketIssueDoc>;
  let outbox: Model<OutboxDoc>;
  let inboxDocs: Model<InboxDoc>;
  let repository: MongoLinearTicketIssueRepository;
  let inbox: MongoInbox;
  let scheduler: FailingOnceScheduler;
  let handler: LinearTicketMovedHandler;

  beforeAll(async () => {
    db = await openTestDatabase();
    issueDocs = db.connection.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    inboxDocs = db.connection.model<InboxDoc>('Inbox', InboxSchema);
    await Promise.all([issueDocs.init(), outbox.init(), inboxDocs.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await Promise.all([issueDocs.deleteMany({}), outbox.deleteMany({}), inboxDocs.deleteMany({})]);
    const clock = new FakeClock(AT);
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(linearEventSchemas)) schemas.register(type, schema);
    const unitOfWork = new MongoTransactionRunner(db.connection); // ONE runner, as UNIT_OF_WORK is one provider of the app
    repository = new MongoLinearTicketIssueRepository(scoped(issueDocs), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)));
    inbox = new MongoInbox(unitOfWork, inboxDocs, clock);
    scheduler = new FailingOnceScheduler(new FakeIdGenerator());
    handler = new LinearTicketMovedHandler({ scheduler, detach: new DetachLinearIssue({ ticketIssues: repository, contexts, unitOfWork }) });

    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const link = expectOk(LinearTicketIssue.reserve({ ticketId: FROM, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId: 'ws-1', teamId: 'team-1', projectId: null } }, system));
    expectOk(link.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, system));
    expectOk(await repository.save(link));
  });

  const deliver = () => inbox.runOnce(handler.consumer, event, () => handler.handle(event));
  const stored = async () => (await repository.findByTicket(FROM)).unwrap();

  it('rolls the detach back when scheduling the last comment fails, and detaches and schedules it on the redelivery', async () => {
    const outboxBefore = await outbox.countDocuments({});

    await expect(deliver()).rejects.toThrow('scheduler unavailable');
    expect((await stored()).toSnapshot().status).toBe('CREATED');
    expect(await inboxDocs.countDocuments({})).toBe(0);
    expect(await outbox.countDocuments({})).toBe(outboxBefore); // no `linear.issue-detached` left behind

    expect(await deliver()).toBe('processed');
    expect((await stored()).toSnapshot()).toMatchObject({ status: 'DETACHED', detachedAt: AT });
    expect(scheduler.tasks.map((task) => task.type)).toEqual([POST_LINEAR_MOVE_NOTICE_TASK]);

    expect(await deliver()).toBe('duplicate');
    expect(scheduler.tasks).toHaveLength(1);
  });
});
