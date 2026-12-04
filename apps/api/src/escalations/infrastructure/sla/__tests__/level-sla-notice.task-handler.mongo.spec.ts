import { escalationsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { NotificationPolicy } from '../../../../notifications/application/notification.policy.js';
import { NotifyAgents } from '../../../../notifications/application/notify-agents.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { CheckLevelSlaNotice } from '../../../application/check-level-sla-notice.js';
import { LEVEL_SLA_NOTICE_TASK } from '../../../application/level-sla-notices.js';
import { LevelSlaNoticeTaskHandler } from '../level-sla-notice.task-handler.js';

const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
const LEAD = '00000000-0000-7000-8000-00000000a003';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('LevelSlaNoticeTaskHandler over the outbox (T15b, ADR-0075)', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let writer: AggregateWriter;

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await outbox.init();
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(escalationsEventSchemas)) schemas.register(type, schema); // the real contracts
    writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
  });
  afterAll(async () => {
    await db.close();
  });

  it('leaves exactly one outbox row when a notification fails between two attempts of the task', async () => {
    const tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    tickets.add({ id: TICKET_2, number: 'IBU-2', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    let failures = 1;
    const flaky = {
      find: (ticketId: string) => (ticketId === TICKET_2 && failures-- > 0 ? Promise.reject(new Error('tickets store unavailable')) : tickets.find(ticketId)),
      visibleTo: tickets.visibleTo.bind(tickets),
    };
    const stored = new InMemoryAgentNotifications();
    const notify = new NotifyAgents({ notifications: stored, tickets: flaky, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator(), supervisors: { supervisorsOf: () => Promise.resolve([LEAD]) } });
    const check = { execute: () => Promise.resolve({ kind: 'NOTIFY', productId: PRODUCT, level: 2, ticketIds: [TICKET, TICKET_2], takerId: null, teamId: TEAM, round: 0, dueAt: new Date('2026-10-20T12:30:00.000Z') }) } as unknown as CheckLevelSlaNotice;
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-20T12:00:00.000Z')), new FakeIdGenerator());
    const handler = new LevelSlaNoticeTaskHandler(check, notify, writer, contexts);
    const run = (attempt: number) => ({ id: 't-1', type: LEVEL_SLA_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload: { escalationId: ESCALATION, leg: 1, clock: 'TAKE', kind: 'AT_RISK' }, attempt, runAt: new Date() });

    await expect(handler.handle(run(1))).rejects.toThrow('tickets store unavailable');
    expect(await handler.handle(run(2))).toEqual({ kind: 'COMPLETED' });

    expect(stored.all().map((notice) => [notice.ticketNumber, notice.slaDueAt])).toEqual([['IBU-1', new Date('2026-10-20T12:30:00.000Z')], ['IBU-2', new Date('2026-10-20T12:30:00.000Z')]]); // the retry tells each ticket once, with the due instant

    const rows = await outbox.find().lean();
    expect(rows.map((row) => [row.type, row.dedupeKey])).toEqual([['escalations.level-sla-at-risk', `${LEVEL_SLA_NOTICE_TASK}:${ESCALATION}:1:TAKE:AT_RISK`]]);
  });
});
