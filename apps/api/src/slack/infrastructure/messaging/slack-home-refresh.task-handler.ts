import { z } from 'zod';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { HomePublishPace, SlackHomeViewers } from '../../application/ports/slack-home.js';
import type { PublishSlackHome } from '../../application/publish-slack-home.js';
import { SLACK_HOME_REFRESH_TASK } from '../../application/slack-home-refresh.js';
import type { SlackActors } from '../inbound/slack-inbound-ports.js';

/** The Slack user only: who to read the Home for is decided when it runs (ADR-0074 §5). */
const payloadSchema = z.strictObject({ slackUserId: z.string().regex(/^[UW][A-Z0-9]{1,40}$/) });

/** Slack that does not answer is tried three times in about three minutes; the facts that follow (or an opening) publish again anyway. */
export const SLACK_HOME_REFRESH_RETRY: RetryPolicy = { maxAttempts: 3, delaysMs: [30_000, 120_000] };

export interface SlackHomeRefreshTaskHandlerDeps {
  /** ADR-0037: whether the installation has a Slack app connected. */
  readonly connected: () => boolean;
  /** Maps the Slack user to the agent they are NOW (the agent itself is read now, so a deactivated one maps to none whatever the directory cached). */
  readonly actors: SlackActors;
  readonly publish: Pick<PublishSlackHome, 'execute'>;
  readonly viewers: Pick<SlackHomeViewers, 'forget'>;
  readonly pace: Pick<HomePublishPace, 'reserve'>;
  readonly clock: Clock;
}

/**
 * The scheduler's handler of `slack.refresh-home` (ADR-0074 §4, §5): one Slack user's Home published again, mapped and read as their agent when it runs,
 * never with anything of the facts that asked for it. It goes at the installation's pace: before its slot, or while Slack asked to wait (429), it pauses
 * (`DEFERRED`, no attempt spent). A Slack user who maps to no agent now gets the fixed view and is forgotten, so nothing more is published for them. It
 * publishes with no hash: it is the newest read, so it replaces whatever Slack shows.
 */
export class SlackHomeRefreshTaskHandler implements ScheduledTaskHandler {
  readonly type = SLACK_HOME_REFRESH_TASK;
  readonly retry = SLACK_HOME_REFRESH_RETRY;

  constructor(private readonly deps: SlackHomeRefreshTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Slack Home refresh task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { slackUserId } = parsed.data;
    const { deps } = this;
    if (!deps.connected()) return TaskOutcome.completed();
    const slot = deps.pace.reserve(run.tenantId, deps.clock.now(), run.id);
    if (slot !== undefined) return TaskOutcome.deferred(slot);
    const actor = await deps.actors.actorOf(slackUserId);
    if (actor === undefined) await deps.viewers.forget(slackUserId);
    const outcome = await deps.publish.execute({ tenantId: run.tenantId, slackUserId, actor, hash: undefined, queued: true });
    switch (outcome.kind) {
      case 'PUBLISHED':
      case 'HASH_CONFLICT':
        return TaskOutcome.completed();
      case 'RATE_LIMITED':
        return TaskOutcome.deferred(new Date(deps.clock.now().getTime() + outcome.retryAfterSeconds * 1000));
      case 'FAILED':
        // Only a Slack that did not answer may answer later; a refused token, a refused view or no app would refuse again.
        return outcome.failure === 'UNAVAILABLE' ? TaskOutcome.retry() : TaskOutcome.completed();
    }
  }
}
