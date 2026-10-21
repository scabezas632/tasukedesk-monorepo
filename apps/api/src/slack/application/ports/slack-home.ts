import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SlackBlock } from './slack-threads.js';

/** A Home tab view (Block Kit, at most 100 blocks): private to the one Slack user it is published for (ADR-0074 §6). */
export interface SlackHomeView {
  readonly type: 'home';
  readonly blocks: readonly SlackBlock[];
}

export interface SlackHomePublication {
  readonly tenantId: TenantId;
  readonly slackUserId: string;
  readonly view: SlackHomeView;
  /** The hash of the view the publication was read against (from the event or the press): a publication made meanwhile wins. */
  readonly hash?: string | undefined;
}

/** Why a publication failed, without anything Slack said in words: no installation, a token refused, a Slack code (safe to log), or a fault. */
export type SlackHomePublishFailure = 'NOT_CONNECTED' | 'AUTH' | 'PLATFORM' | 'UNAVAILABLE';

export type SlackHomePublishOutcome =
  | { readonly kind: 'PUBLISHED' }
  /** Another publication replaced the view this one was read against: the newer one stays. */
  | { readonly kind: 'HASH_CONFLICT' }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  | { readonly kind: 'FAILED'; readonly failure: SlackHomePublishFailure; readonly code?: string };

/**
 * ADR-0074 §5: publishes the Home tab of one Slack user (`views.publish`, no scope of its own). It never retries by itself: a 429 is answered with its
 * Retry-After for the caller to decide.
 */
export interface SlackHomePublisher {
  publish(publication: SlackHomePublication): Promise<SlackHomePublishOutcome>;
}
