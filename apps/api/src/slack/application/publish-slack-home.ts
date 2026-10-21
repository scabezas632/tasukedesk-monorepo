import type { AgentActorRef } from '../../identity/application/actor-ref.assembler.js';
import type { AppLogger, LogFields } from '../../shared/application/app-logger.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ComposeSlackHome } from './compose-slack-home.js';
import type { SlackHomePublisher, SlackHomePublishOutcome, SlackHomeViews } from './ports/slack-home.js';

export interface PublishSlackHomeDeps {
  readonly compose: Pick<ComposeSlackHome, 'execute'>;
  readonly views: SlackHomeViews;
  readonly publisher: SlackHomePublisher;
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
}

/**
 * ADR-0074 §4-§6: publishes the Home tab of one Slack user, read as THEIR agent at this instant and never for anyone else; a Slack user without an agent gets
 * the fixed view and nothing is read. A publication that did not happen is logged with its outcome and Slack's code only, never with the view's content
 * (golden rule 7). Slice 1 publishes on opening and on Refresh only; a 429 is not retried (the next opening publishes again).
 */
export class PublishSlackHome {
  constructor(private readonly deps: PublishSlackHomeDeps) {}

  async execute(command: PublishSlackHomeCommand): Promise<SlackHomePublishOutcome> {
    const { views } = this.deps;
    const view = command.actor === undefined ? views.unmapped() : views.home(await this.deps.compose.execute({ actor: command.actor }), command.notice);
    const outcome = await this.deps.publisher.publish({ tenantId: command.tenantId, slackUserId: command.slackUserId, view, hash: command.hash });
    this.report(outcome);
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
