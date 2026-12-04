import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import type { DirectMessageCommand, DirectMessageOutcome } from '../../../application/send-notice-direct-message.js';
import { directMessageKeyOf, SEND_NOTICE_DIRECT_MESSAGE_TASK } from '../../../application/send-notice-direct-message.js';
import { SlackDirectMessageNotices } from '../slack-direct-message-notices.handler.js';
import { SlackDirectMessageTaskHandler } from '../slack-direct-message.task-handler.js';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const id = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const [NOTICE, AGENT] = [id(0xb1), id(0xa1)];
const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: id(0xfe), type, schemaVersion: 1, occurredAt: NOW, aggregateType: 'AgentNotification', aggregateId: NOTICE, aggregateVersion: 1,
  tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'c', causationId: 'c', payload,
});
const NOTIFIED = { noticeId: NOTICE, recipientId: AGENT, kind: 'TICKET_ASSIGNED' };

/** ADR-0140 §3: every stored notice schedules ONE task that may tell it as a direct message. */
describe('SlackDirectMessageNotices', () => {
  let scheduler: InMemoryScheduler;
  let connected: boolean;
  let consumer: SlackDirectMessageNotices;

  beforeEach(() => {
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    connected = true;
    consumer = new SlackDirectMessageNotices({ scheduler, connected: () => connected, clock: new FakeClock(NOW) });
  });

  it('is its own consumer of `notifications.agent-notified`', () => {
    expect(consumer.consumer).toBe('slack-direct-messages');
    expect(consumer.eventTypes).toEqual(['notifications.agent-notified']);
  });

  it('schedules one task with ids and the kind only, keyed by the notice, due now', async () => {
    await consumer.handle(envelope('notifications.agent-notified', NOTIFIED));

    expect(scheduler.pending()).toEqual([expect.objectContaining({ type: SEND_NOTICE_DIRECT_MESSAGE_TASK, payload: NOTIFIED, runAt: NOW, dedupeKey: directMessageKeyOf(NOTICE) })]);
  });

  it('schedules nothing twice for a redelivered event', async () => {
    await consumer.handle(envelope('notifications.agent-notified', NOTIFIED));
    await consumer.handle(envelope('notifications.agent-notified', NOTIFIED));

    expect(scheduler.pending()).toHaveLength(1);
  });

  it('schedules nothing without a Slack app', async () => {
    connected = false;

    await consumer.handle(envelope('notifications.agent-notified', NOTIFIED));

    expect(scheduler.pending()).toEqual([]);
  });

  it.each([
    ['a payload that breaks its contract', envelope('notifications.agent-notified', { noticeId: 'x' })],
    ['an event it does not follow', envelope('ticketing.ticket-opened', NOTIFIED)],
  ])('rejects %s for good', async (_why, event) => {
    await expect(consumer.handle(event)).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(scheduler.pending()).toEqual([]);
  });
});

const run = (payload: Record<string, unknown> = NOTIFIED): ScheduledTaskRun => ({ id: 't1', type: SEND_NOTICE_DIRECT_MESSAGE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: NOW });

/** The scheduler's handler of `slack.post-direct-message`. */
describe('SlackDirectMessageTaskHandler', () => {
  let outcome: DirectMessageOutcome;
  let commands: [DirectMessageCommand, string][];
  let handler: SlackDirectMessageTaskHandler;

  beforeEach(() => {
    outcome = { kind: 'DONE' };
    commands = [];
    handler = new SlackDirectMessageTaskHandler({ execute: (command, claimant) => (commands.push([command, claimant]), Promise.resolve(outcome)) });
  });

  it('runs the use case for the notice, in the tenant of the task, claimed by the run', async () => {
    expect(handler.type).toBe('slack.post-direct-message');

    expect(await handler.handle(run())).toEqual(TaskOutcome.completed());
    expect(commands).toEqual([[{ tenantId: TEST_TENANT_ID, ...NOTIFIED }, 't1']]);
  });

  it('pauses while a wait is asked (no attempt spent) and retries a fault of Slack', async () => {
    const until = new Date(NOW.getTime() + 5_000);
    outcome = { kind: 'WAIT', until };
    expect(await handler.handle(run())).toEqual(TaskOutcome.deferred(until));

    outcome = { kind: 'RETRY' };
    expect(await handler.handle(run())).toEqual(TaskOutcome.retry());
  });

  it('fails for good on an invalid payload, without echoing it', async () => {
    const failure = await handler.handle(run({ noticeId: 'ada@corp.test' })).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect((failure as Error).message).not.toContain('ada@corp.test');
    expect(commands).toEqual([]);
  });
});
