import { WebAPIRequestError } from '@slack/web-api';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { ParentSearch, SlackPoster, SlackPostOutcome, SlackPostRequest } from '../../application/ports/slack-threads.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/** Slack's answers that no retry fixes: the channel is gone, archived or the bot is not in it, or the text was refused. Anything else of Slack's is a fault. */
const REFUSALS = new Set(['channel_not_found', 'not_in_channel', 'is_archived', 'msg_too_long', 'no_text', 'invalid_blocks', 'restricted_action', 'thread_not_found']);
/** The mark of a thread's parent (Slack message metadata): the ticket id only, which its panel link already carries. */
export const PARENT_EVENT_TYPE = 'tasuke_ticket_thread';
/** Failures to open a connection at all: the request never left, so nothing can have been posted. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
/** How far `findParent` reads the channel's history: enough for any channel's last hour, and bounded. */
const HISTORY_PAGE = 200;
const HISTORY_PAGES = 5;

interface HistoryMessage {
  readonly ts?: string;
  readonly metadata?: { readonly event_type?: string; readonly event_payload?: { readonly ticket_id?: unknown } };
}

/**
 * `chat.postMessage` with the bot token (`chat:write`): a parent, or a reply with `thread_ts`. Mrkdwn on, link unfurls off (a thread is not a preview).
 * Slack has no idempotency key: a post whose answer never came is `UNCERTAIN`, not `UNAVAILABLE`, and a parent can be found again in the channel's history
 * (`channels:history`, `groups:history`) by the mark it carries.
 */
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
        // ADR-0070 §3: an `@channel` or `@here` typed as text never notifies, even if Slack's default changes (entities are escaped by the composer).
        link_names: false,
        ...(request.blocks === undefined ? {} : { blocks: [...request.blocks] }),
        unfurl_links: false,
        unfurl_media: false,
        ...(request.threadTs === undefined
          ? { metadata: { event_type: PARENT_EVENT_TYPE, event_payload: { ticket_id: request.ticketId } } }
          : { thread_ts: request.threadTs }),
      });
      return typeof answer.ts === 'string' ? { kind: 'POSTED', ts: answer.ts } : { kind: 'UNCERTAIN' };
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
          return neverSent(error) ? { kind: 'UNAVAILABLE' } : { kind: 'UNCERTAIN' };
      }
    }
  }

  async findParent(channelId: string, ticketId: string, since: Date): Promise<ParentSearch> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return { kind: 'UNAVAILABLE' };
    const client = this.clients.for(token);
    let cursor: string | undefined;
    try {
      for (let page = 0; page < HISTORY_PAGES; page += 1) {
        const answer = await client.conversations.history({
          channel: channelId,
          oldest: (since.getTime() / 1000).toFixed(6),
          include_all_metadata: true,
          limit: HISTORY_PAGE,
          ...(cursor === undefined ? {} : { cursor }),
        });
        const found = ((answer.messages ?? []) as HistoryMessage[]).find(
          (message) => message.metadata?.event_type === PARENT_EVENT_TYPE && message.metadata.event_payload?.ticket_id === ticketId && typeof message.ts === 'string',
        );
        if (found?.ts !== undefined) return { kind: 'FOUND', ts: found.ts };
        cursor = answer.response_metadata?.next_cursor;
        if (answer.has_more !== true || cursor === undefined || cursor === '') break;
      }
    } catch {
      return { kind: 'UNAVAILABLE' };
    }
    return { kind: 'ABSENT' };
  }
}

/** The SDK's `fetch` fails with the cause of the connection error (`ECONNREFUSED`, ...); a timeout or a broken answer has none of those. */
const neverSent = (error: unknown): boolean => {
  if (!(error instanceof WebAPIRequestError)) return false;
  const original = error.original as { code?: unknown; cause?: { code?: unknown } };
  const code = original.cause?.code ?? original.code;
  return typeof code === 'string' && NOT_SENT.has(code);
};
