import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackBlock } from '../../application/ports/slack-threads.js';
import type { EphemeralTarget, SlackResponder } from '../inbound/slack-inbound-ports.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/**
 * `SlackResponder` over the Web API with the bot token: `chat.postEphemeral` (`chat:write`) and `views.open` (no scope of its own). A failure is logged with
 * the method and Slack's code, never the text, and dropped: an answer is a courtesy, what was done is already done.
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

  openView(triggerId: string, view: SlackBlock): Promise<boolean> {
    return this.call('views.open', (token) => this.clients.for(token).views.open({ trigger_id: triggerId, view: view as never }));
  }

  /** `true` when Slack took it; a failure is logged with the method and Slack's code only. */
  private async call(method: string, run: (token: string) => Promise<unknown>): Promise<boolean> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) {
      this.logger.warn('slack_respond_failed', { method, code: 'not_connected' });
      return false;
    }
    try {
      await run(token);
      return true;
    } catch (error) {
      const failure = slackCallFailureOf(error);
      this.logger.warn('slack_respond_failed', { method, code: failure.kind === 'PLATFORM' ? failure.error : failure.kind.toLowerCase() });
      return false;
    }
  }
}
