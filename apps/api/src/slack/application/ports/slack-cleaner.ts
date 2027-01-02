/** A message of a thread, as removing it needs it: never its text. */
export interface SlackThreadMessage {
  readonly ts: string;
  /** Posted by Tasuke Desk's bot. */
  readonly ours: boolean;
  /** It carries our metadata: one of ours without it was posted before replies had it. */
  readonly marked: boolean;
  /** The ticket message whose text it carries. */
  readonly messageId?: string;
}

/** `GONE`: not there any more. `LATER`: Slack asked to wait. `STOPPED`: only a person can go on. */
export type SlackCleanupFailure =
  | { readonly kind: 'GONE' }
  | { readonly kind: 'LATER'; readonly retryAfterSeconds: number }
  | { readonly kind: 'STOPPED'; readonly reason: 'DISCONNECTED' | 'NOT_ALLOWED' };

/** `LOST`: Slack does not know that `cursor` any more; it keeps one between two waits, and not for long. */
export type SlackRepliesPage = { readonly kind: 'LOST' } | { readonly kind: 'PAGE'; readonly messages: readonly SlackThreadMessage[]; readonly nextCursor: string | undefined };

/**
 * Application port (ADR-0191 §7): `conversations.replies` (`channels:history`, `groups:history`) and `chat.delete` (`chat:write`, only what the bot posted). Anything else Slack
 * answers is thrown, with its code alone.
 */
export interface SlackCleaner {
  /** One page of a thread, its parent included, without the placeholder of a deleted one. */
  replies(channelId: string, parentTs: string, cursor: string | undefined): Promise<SlackRepliesPage | SlackCleanupFailure>;
  delete(channelId: string, ts: string): Promise<{ readonly kind: 'DELETED' } | SlackCleanupFailure>;
}
