import type { SlackBlock, SlackPostOutcome } from './slack-threads.js';

/** A notice told to one Slack user: `chat.postMessage` with the user's id as the channel (the app's Messages tab, ADR-0140 §5). */
export interface SlackDirectMessageRequest {
  readonly slackUserId: string;
  /** The notification's fallback text. */
  readonly text: string;
  readonly blocks: readonly SlackBlock[];
}

/**
 * Application port: posts a direct message with the bot token (`chat:write`; `im:write` stays out, ADR-0054 §2). It is never edited later (ADR-0140 §4). Slack has no
 * idempotency key: a post whose answer never came is `UNCERTAIN` and is never repeated.
 */
export interface SlackDirectMessagePoster {
  post(request: SlackDirectMessageRequest): Promise<SlackPostOutcome>;
}
