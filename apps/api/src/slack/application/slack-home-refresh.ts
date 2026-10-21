import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** ADR-0074 §5: the task that publishes one Slack user's Home again, read when it runs. */
export const SLACK_HOME_REFRESH_TASK = 'slack.refresh-home';

/** ADR-0074 §5: how long a republication waits, so that the facts of a burst give one publication per Slack user. */
export const SLACK_HOME_REFRESH_DELAY_MS = 15_000;

/** One pending republication per Slack user in the organization (the scheduler's dedupe key is per tenant). */
export const slackHomeRefreshKeyOf = (slackUserId: string): string => `slack-home:${slackUserId}`;

/**
 * The republication of one Slack user's Home at `runAt`. The payload is the Slack user only (ADR-0074 §5, §6): the task maps them to their agent and reads
 * the Home when it runs, never with anything of the fact that asked for it. While one is pending, scheduling another changes nothing.
 */
export const slackHomeRefreshOf = (slackUserId: string, runAt: Date): ScheduleTask => ({
  type: SLACK_HOME_REFRESH_TASK,
  payload: { slackUserId },
  runAt,
  dedupeKey: slackHomeRefreshKeyOf(slackUserId),
});
