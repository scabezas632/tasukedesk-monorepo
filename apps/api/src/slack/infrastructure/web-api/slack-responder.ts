import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackBlock } from '../../application/ports/slack-threads.js';
import type { EphemeralTarget, OpenedView, SlackResponder, ViewUpdate } from '../inbound/slack-inbound-ports.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/**
 * `SlackResponder` over the Web API with the bot token: `chat.postEphemeral` (`chat:write`), `views.open` and `views.update` (no scope of their own). A
 * failure is logged with the method and Slack's code, never the text or the view, and dropped: an answer is a courtesy, what was done is already done.
 */
export class WebApiSlackResponder implements SlackResponder {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
    private readonly logger: AppLogger,
  ) {}

  async ephemeral(to: EphemeralTarget, message: { readonly text: string; readonly blocks?: readonly SlackBlock[] }): Promise<void> {
    await this.call('chat.postEphemeral', (token) =>
      this.clients.for(token).chat.postEphemeral({
        channel: to.channelId,
        user: to.userId,
        text: message.text,
        ...(to.threadTs === undefined ? {} : { thread_ts: to.threadTs }),
        ...(message.blocks === undefined ? {} : { blocks: [...message.blocks] }),
      }),
    );
  }

  async openView(triggerId: string, view: SlackBlock): Promise<OpenedView> {
    const answer = await this.call('views.open', (token) => this.clients.for(token).views.open({ trigger_id: triggerId, view: view as never }));
    const opened = answer === undefined ? undefined : answer.view;
    // Slack answers the view it opened; one without an id cannot be replaced later, so it is told as not opened.
    if (opened?.id === undefined) return { opened: false };
    return { opened: true, viewId: opened.id, hash: opened.hash };
  }

  async updateView(update: ViewUpdate): Promise<boolean> {
    const answer = await this.call('views.update', (token) =>
      this.clients.for(token).views.update({ view_id: update.viewId, view: update.view as never, ...(update.hash === undefined ? {} : { hash: update.hash }) }),
    );
    return answer !== undefined;
  }

  /** What Slack answered when it took the call; `undefined` for a failure, logged with the method and Slack's code only. */
  private async call<T>(method: string, run: (token: string) => Promise<T>): Promise<T | undefined> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) {
      this.logger.warn('slack_respond_failed', { method, code: 'not_connected' });
      return undefined;
    }
    try {
      return await run(token);
    } catch (error) {
      const failure = slackCallFailureOf(error);
      this.logger.warn('slack_respond_failed', { method, code: failure.kind === 'PLATFORM' ? failure.error : failure.kind.toLowerCase() });
      return undefined;
    }
  }
}
