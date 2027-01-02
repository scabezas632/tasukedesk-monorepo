import { WebAPIPlatformError } from '@slack/web-api';
import type { SlackAppSettings, SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackCleaner, SlackCleanupFailure, SlackRepliesPage } from '../../application/ports/slack-cleaner.js';
import { PARENT_EVENT_TYPE, REPLY_EVENT_TYPE } from '../../application/ports/slack-threads.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

const GONE = new Set(['message_not_found', 'thread_not_found']);
// Read from Slack's own code: the posts' translation takes `missing_scope` for a token that does not work, and here it is a permission.
// `channel_not_found` too: a private channel the bot was taken out of may answer it, and its messages are still there.
const NOT_ALLOWED = new Set(['channel_not_found', 'not_in_channel', 'cant_delete_message', 'missing_scope', 'no_permission', 'is_archived', 'restricted_action', 'access_denied', 'ekm_access_denied', 'team_access_not_granted', 'compliance_exports_prevent_deletion']);
const DISCONNECTED = new Set(['account_inactive', 'token_revoked', 'token_expired', 'invalid_auth', 'not_authed', 'not_allowed_token_type']);
/** What Slack may answer for one page; it may answer fewer (15 for an app outside the Marketplace). */
const PAGE_LIMIT = 200;

/** Its message is Slack's code and nothing else: it reaches a log. */
export class SlackCopyNotRemovedError extends Error {
  constructor(code: string) {
    super(`Slack did not remove a message: ${code}`);
    this.name = 'SlackCopyNotRemovedError';
  }
}

interface ReplyMessage {
  readonly ts?: string;
  readonly user?: string;
  readonly subtype?: string;
  readonly metadata?: { readonly event_type?: string; readonly event_payload?: { readonly message_id?: unknown } };
}

/** `SlackCleaner` over the Web API with the bot token. */
export class WebApiSlackCleaner implements SlackCleaner {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined } & Pick<SlackAppSettings, 'current'>,
  ) {}

  async replies(channelId: string, parentTs: string, cursor: string | undefined): Promise<SlackRepliesPage | SlackCleanupFailure> {
    const token = this.app.tokens()?.botToken;
    const botUserId = this.app.current()?.workspace.botUserId;
    if (token === undefined || botUserId === undefined) return { kind: 'STOPPED', reason: 'DISCONNECTED' };
    try {
      const answer = await this.clients.for(token).conversations.replies({ channel: channelId, ts: parentTs, include_all_metadata: true, limit: PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) });
      const messages = ((answer.messages ?? []) as ReplyMessage[]).flatMap(({ ts, user, subtype, metadata }) => {
        if (ts === undefined || subtype === 'tombstone') return [];
        const marked = metadata?.event_type === PARENT_EVENT_TYPE || metadata?.event_type === REPLY_EVENT_TYPE;
        const messageId = metadata?.event_payload?.message_id;
        return [{ ts, ours: marked || user === botUserId, marked, ...(marked && typeof messageId === 'string' ? { messageId } : {}) }];
      });
      return { kind: 'PAGE', messages, nextCursor: answer.response_metadata?.next_cursor || undefined };
    } catch (error) {
      if (error instanceof WebAPIPlatformError && error.data.error === 'invalid_cursor') return { kind: 'LOST' };
      return failureOf(error);
    }
  }

  async delete(channelId: string, ts: string): Promise<{ readonly kind: 'DELETED' } | SlackCleanupFailure> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return { kind: 'STOPPED', reason: 'DISCONNECTED' };
    try {
      await this.clients.for(token).chat.delete({ channel: channelId, ts });
      return { kind: 'DELETED' };
    } catch (error) {
      return failureOf(error);
    }
  }
}

function failureOf(error: unknown): SlackCleanupFailure {
  if (error instanceof WebAPIPlatformError) {
    const code = error.data.error;
    if (GONE.has(code)) return { kind: 'GONE' };
    if (NOT_ALLOWED.has(code)) return { kind: 'STOPPED', reason: 'NOT_ALLOWED' };
    if (DISCONNECTED.has(code)) return { kind: 'STOPPED', reason: 'DISCONNECTED' };
  }
  const failure = slackCallFailureOf(error);
  if (failure.kind === 'RATE_LIMITED') return { kind: 'LATER', retryAfterSeconds: failure.retryAfterSeconds };
  throw new SlackCopyNotRemovedError(failure.kind === 'PLATFORM' ? failure.error : 'unavailable');
}
