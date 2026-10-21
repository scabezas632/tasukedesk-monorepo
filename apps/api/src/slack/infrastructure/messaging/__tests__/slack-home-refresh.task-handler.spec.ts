import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemorySlackHomeViewers } from '../../../../../test/in-memory/in-memory-slack-home-viewers.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import type { SlackHomePublishOutcome } from '../../../application/ports/slack-home.js';
import type { PublishSlackHomeCommand } from '../../../application/publish-slack-home.js';
import { SLACK_HOME_REFRESH_TASK } from '../../../application/slack-home-refresh.js';
import { InMemoryHomePublishPace } from '../../home/in-memory-home-publish-pace.js';
import { SlackHomeRefreshTaskHandler } from '../slack-home-refresh.task-handler.js';

const T0 = new Date('2026-10-20T12:00:00.000Z');
const ADA: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a9', tenantAdmin: false, memberships: [], teamIds: [] };
const run = (id: string, payload: Record<string, unknown> = { slackUserId: 'U0ADA' }): ScheduledTaskRun => ({ id, type: SLACK_HOME_REFRESH_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: T0 });

/** ADR-0074 §4, §5: the republication of one Slack user's Home, mapped and read when it runs, at the installation's pace. */
describe('the Home refresh task', () => {
  let clock: FakeClock;
  let published: PublishSlackHomeCommand[];
  let outcome: SlackHomePublishOutcome;
  let agents: Map<string, AgentActorRef>;
  let viewers: InMemorySlackHomeViewers;
  let connected: boolean;
  let handler: SlackHomeRefreshTaskHandler;

  beforeEach(() => {
    clock = new FakeClock(T0);
    published = [];
    outcome = { kind: 'PUBLISHED' };
    agents = new Map([['U0ADA', ADA]]);
    viewers = new InMemorySlackHomeViewers();
    connected = true;
    handler = new SlackHomeRefreshTaskHandler({
      connected: () => connected,
      actors: { actorOf: (slackUserId) => Promise.resolve(agents.get(slackUserId)) },
      publish: { execute: (command) => (published.push(command), Promise.resolve(outcome)) },
      viewers,
      pace: new InMemoryHomePublishPace(),
      clock,
    });
  });

  it('publishes the Home read now as the agent the Slack user maps to now, queued and with no hash (it is the newest read)', async () => {
    expect(handler.type).toBe(SLACK_HOME_REFRESH_TASK);

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.completed());

    expect(published).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, queued: true }]);
  });

  it('publishes the fixed view to a Slack user who maps to no agent now (a deactivated one) and forgets them', async () => {
    await viewers.opened('U0ADA', ADA.agentId, T0);
    agents.clear();

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.completed());

    expect(published).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: undefined, hash: undefined, queued: true }]);
    expect(viewers.entries.size).toBe(0);
  });

  it('waits for its slot of the pace, without spending an attempt', async () => {
    await handler.handle(run('t1'));

    expect(await handler.handle(run('t2', { slackUserId: 'U0GRACE' }))).toEqual(TaskOutcome.deferred(new Date(T0.getTime() + 1_000)));
    expect(published).toHaveLength(1);
    clock.advance({ seconds: 1 });
    expect(await handler.handle(run('t2', { slackUserId: 'U0GRACE' }))).toEqual(TaskOutcome.completed());
  });

  it('waits out a 429 at its Retry-After, without spending an attempt', async () => {
    outcome = { kind: 'RATE_LIMITED', retryAfterSeconds: 30 };

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.deferred(new Date(T0.getTime() + 30_000)));
  });

  it.each([
    ['a newer view won (hash conflict)', { kind: 'HASH_CONFLICT' } as const],
    ['Slack was disconnected meanwhile', { kind: 'FAILED', failure: 'NOT_CONNECTED' } as const],
    ['the token was refused', { kind: 'FAILED', failure: 'AUTH' } as const],
    ['Slack refused the view', { kind: 'FAILED', failure: 'PLATFORM', code: 'invalid_blocks' } as const],
  ])('completes when %s: trying again would not change it (the next fact or opening publishes again)', async (_, failed) => {
    outcome = failed;

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.completed());
  });

  it('tries again when Slack did not answer', async () => {
    outcome = { kind: 'FAILED', failure: 'UNAVAILABLE' };

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.retry());
  });

  it('publishes nothing without a Slack app (ADR-0037)', async () => {
    connected = false;

    expect(await handler.handle(run('t1'))).toEqual(TaskOutcome.completed());
    expect(published).toEqual([]);
  });

  it.each([[{}], [{ slackUserId: '' }], [{ slackUserId: 'U0ADA', ticketId: 'x' }], [{ slackUserId: 'not a slack id' }]])('fails for good on a payload it never schedules: %o', async (payload) => {
    await expect(handler.handle(run('t1', payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
