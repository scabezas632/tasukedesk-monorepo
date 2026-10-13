import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackPoster, SlackPostOutcome, SlackPostRequest } from '../../application/ports/slack-threads.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/** Slack's answers that no retry fixes: the channel is gone, archived or the bot is not in it, or the text was refused. Anything else of Slack's is a fault. */
const REFUSALS = new Set(['channel_not_found', 'not_in_channel', 'is_archived', 'msg_too_long', 'no_text', 'invalid_blocks', 'restricted_action', 'thread_not_found']);

/** `chat.postMessage` with the bot token (`chat:write`): a parent, or a reply with `thread_ts`. Mrkdwn on, link unfurls off (a thread is not a preview). */
export class WebApiSlackPoster implements SlackPoster {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
  ) {}

  async post(request: SlackPostRequest): Promise<SlackPostOutcome> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return { kind: 'REFUSED', code: 'not_connected' };
    try {
      const answer = await this.clients.for(token).chat.postMessage({
        channel: request.channelId,
        text: request.text,
        mrkdwn: true,
        unfurl_links: false,
        unfurl_media: false,
        ...(request.threadTs === undefined ? {} : { thread_ts: request.threadTs }),
      });
      return typeof answer.ts === 'string' ? { kind: 'POSTED', ts: answer.ts } : { kind: 'UNAVAILABLE' };
    } catch (error) {
      const failure = slackCallFailureOf(error);
      switch (failure.kind) {
        case 'RATE_LIMITED':
          return { kind: 'RATE_LIMITED', retryAfterSeconds: failure.retryAfterSeconds };
        case 'AUTH':
          return { kind: 'REFUSED', code: 'invalid_auth' };
        case 'PLATFORM':
          return REFUSALS.has(failure.error) ? { kind: 'REFUSED', code: failure.error } : { kind: 'UNAVAILABLE' };
        case 'UNAVAILABLE':
          return { kind: 'UNAVAILABLE' };
      }
    }
  }
}
