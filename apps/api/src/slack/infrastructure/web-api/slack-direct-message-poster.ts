import type { KnownBlock } from '@slack/web-api';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackDirectMessagePoster, SlackDirectMessageRequest, SlackDirectPostOutcome } from '../../application/ports/slack-direct-message-poster.js';
import { outcomeOfFailure } from './slack-poster.js';
import type { SlackWebClients } from './slack-web-clients.js';

/**
 * Slack's answers that no retry fixes for a direct message: the user is gone or deactivated, cannot be written to, or the message was refused. Anything else of Slack's is a fault.
 */
const REFUSALS = new Set([
  'channel_not_found', 'user_not_found', 'users_not_found', 'user_disabled', 'account_inactive', 'cannot_dm_bot', 'cant_dm', 'not_in_channel', 'is_archived',
  'messages_tab_disabled', 'restricted_action', 'msg_too_long', 'no_text', 'invalid_blocks',
]);

/**
 * ADR-0140 §3, §5: `chat.postMessage` with the bot token (`chat:write`) and the Slack user's id as the channel: it lands in the app's Messages tab, so `im:write` stays out.
 * Mrkdwn on, no mentions and no unfurls. Slack has no idempotency key: a post whose answer never came is `UNCERTAIN`, not `UNAVAILABLE`.
 */
export class WebApiSlackDirectMessagePoster implements SlackDirectMessagePoster {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
  ) {}

  async post(request: SlackDirectMessageRequest): Promise<SlackDirectPostOutcome> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return { kind: 'REFUSED', code: 'not_connected' };
    try {
      const answer = await this.clients.for(token).chat.postMessage({
        channel: request.slackUserId,
        text: request.text,
        blocks: [...request.blocks] as unknown as KnownBlock[], // composed by `composeDirectMessage`, which only writes Block Kit
        mrkdwn: true,
        link_names: false,
        unfurl_links: false,
        unfurl_media: false,
      });
      return typeof answer.ts === 'string' ? { kind: 'POSTED', ts: answer.ts, channelId: answer.channel ?? request.slackUserId } : { kind: 'UNCERTAIN' };
    } catch (error) {
      // A failed call never answers `POSTED`.
      return outcomeOfFailure(error, REFUSALS) as SlackDirectPostOutcome;
    }
  }
}
