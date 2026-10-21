import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackBlock } from '../../application/ports/slack-threads.js';
import type { EphemeralTarget, OpenedView, SlackResponder, ViewUpdate, ViewUpdateOutcome } from '../inbound/slack-inbound-ports.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/**
 * `SlackResponder` over the Web API with the bot token: `chat.postEphemeral` (`chat:write`), `views.open` and `views.update` (no scope of their own). A
 * failure is logged with the method and Slack's code, never the text or the view, and dropped: an answer is a courtesy, what was done is already done.
 */
/** Slack's codes for a modal that is no longer there to replace: the person closed it, or it changed meanwhile. */
const MODAL_GONE = new Set(['not_found', 'hash_conflict']);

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
    const opened = answer.ok ? answer.value.view : undefined;
    // Slack answers the view it opened; one without an id cannot be replaced later, so it is told as not opened.
    if (opened?.id === undefined) return { opened: false };
    return { opened: true, viewId: opened.id, hash: opened.hash };
  }

  async updateView(update: ViewUpdate): Promise<ViewUpdateOutcome> {
    const answer = await this.call('views.update', (token) =>
      this.clients.for(token).views.update({ view_id: update.viewId, view: update.view as never, ...(update.hash === undefined ? {} : { hash: update.hash }) }),
    );
    if (answer.ok) return 'UPDATED';
    return MODAL_GONE.has(answer.code) ? 'CLOSED' : 'FAILED';
  }

  /** What Slack answered when it took the call, or the code of its failure, logged with the method and that code only. */
  private async call<T>(method: string, run: (token: string) => Promise<T>): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string }> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return this.failed(method, 'not_connected');
    try {
      return { ok: true, value: await run(token) };
    } catch (error) {
      const failure = slackCallFailureOf(error);
      return this.failed(method, failure.kind === 'PLATFORM' ? failure.error : failure.kind.toLowerCase());
    }
  }

  private failed(method: string, code: string): { readonly ok: false; readonly code: string } {
    this.logger.warn('slack_respond_failed', { method, code });
    return { ok: false, code };
  }
}
