import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { AppLogger, LogFields } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ComposeSlackHome } from './compose-slack-home.js';
import type { HomePublishPace, SlackHomePublisher, SlackHomePublishOutcome, SlackHomeViews } from './ports/slack-home.js';
import { slackHomeRefreshOf } from './slack-home-refresh.js';

export interface PublishSlackHomeDeps {
  readonly compose: Pick<ComposeSlackHome, 'execute'>;
  readonly views: SlackHomeViews;
  readonly publisher: SlackHomePublisher;
  /** ADR-0074 §5: the pace of `views.publish` of the installation (its organization). */
  readonly pace: Pick<HomePublishPace, 'takeNow' | 'pauseUntil'>;
  /** Where an opening that met a 429 is republished from, at Retry-After. */
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

export interface PublishSlackHomeCommand {
  readonly tenantId: TenantId;
  readonly slackUserId: string;
  /** The agent the Slack user maps to now (ADR-0054 §5), `undefined` for none: the fixed view, with no data (ADR-0074 §4). */
  readonly actor: AgentActorRef | undefined;
  /** The hash of the view it replaces, from the event or the press. */
  readonly hash: string | undefined;
  /** ADR-0074 §3: what came of the agent's action from the Home (done, or why not), said at the top; the Home has no channel for an ephemeral answer. */
  readonly notice?: string | undefined;
  /**
   * A republication of the refresh task, which reserved its slot of the pace and waits out a 429 itself. Absent: an opening, a Refresh or the outcome of an
   * action, which go first (the next slot is taken for them) and, on a 429, leave a republication for Retry-After.
   */
  readonly queued?: true;
}

/**
 * ADR-0074 §4-§6: publishes the Home tab of one Slack user, read as THEIR agent at this instant and never for anyone else; a Slack user without an agent gets
 * the fixed view and nothing is read. A publication that did not happen is logged with its outcome and Slack's code only, never with the view's content
 * (golden rule 7). ADR-0074 §5: every publication goes through the installation's pace; a 429 holds the queued ones until Retry-After, and an opening or a
 * Refresh that met it is republished then by the refresh task (read then, so the notice of an action is not carried over).
 */
export class PublishSlackHome {
  constructor(private readonly deps: PublishSlackHomeDeps) {}

  async execute(command: PublishSlackHomeCommand): Promise<SlackHomePublishOutcome> {
    const { views, pace, clock } = this.deps;
    if (command.queued !== true) pace.takeNow(command.tenantId, clock.now());
    const view = command.actor === undefined ? views.unmapped() : views.home(await this.deps.compose.execute({ actor: command.actor }), command.notice);
    const outcome = await this.deps.publisher.publish({ tenantId: command.tenantId, slackUserId: command.slackUserId, view, hash: command.hash });
    this.report(outcome);
    if (outcome.kind === 'RATE_LIMITED') {
      const until = new Date(clock.now().getTime() + outcome.retryAfterSeconds * 1000);
      pace.pauseUntil(command.tenantId, until);
      if (command.queued !== true) await this.deps.scheduler.schedule(slackHomeRefreshOf(command.slackUserId, until));
    }
    return outcome;
  }

  private report(outcome: SlackHomePublishOutcome): void {
    const { logger } = this.deps;
    switch (outcome.kind) {
      case 'PUBLISHED':
        return;
      case 'HASH_CONFLICT':
        // A newer publication of the same user's Home came first: it stays.
        return logger.info('slack_home_not_published', { outcome: outcome.kind });
      case 'RATE_LIMITED':
        return logger.warn('slack_home_not_published', { outcome: outcome.kind, retryAfterSeconds: outcome.retryAfterSeconds });
      case 'FAILED': {
        const fields: LogFields = outcome.code === undefined ? { outcome: outcome.kind, failure: outcome.failure } : { outcome: outcome.kind, failure: outcome.failure, code: outcome.code };
        return logger.warn('slack_home_not_published', fields);
      }
    }
  }
}
