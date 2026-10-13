import { LogLevel, WebAPIPlatformError, WebAPIRateLimitedError, WebClient } from '@slack/web-api';
import type { Logger } from '@slack/web-api';

export interface SlackWebClientsOptions {
  /** `SLACK_API_URL`: Slack's Web API, replaced by a fake in tests only. Ends with a slash. */
  readonly apiUrl: string;
  /** How long one call may take before it is given up as Slack being unavailable. */
  readonly timeoutMs: number;
}

/**
 * The SDK writes nothing anywhere: its own logger would print request details (golden rule 7, and a token must never reach a log, ADR-0054 §3). Failures
 * reach the caller as errors, and the caller logs ids and a code at its boundary.
 */
const SILENT: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  setLevel: () => undefined,
  getLevel: () => LogLevel.ERROR,
  setName: () => undefined,
};

/** What a failed call of the Web API means for Tasuke, without anything Slack said in words: a token refused, a wait asked for, or a fault. */
export type SlackCallFailure =
  | { readonly kind: 'AUTH' }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  /** A Slack error code (`channel_not_found`, `not_in_channel`, ...): a closed vocabulary of Slack's, safe to log. */
  | { readonly kind: 'PLATFORM'; readonly error: string }
  | { readonly kind: 'UNAVAILABLE' };

/** Slack's answers that mean the token itself does not work (revoked, of the wrong kind, of a deleted app). */
const AUTH_ERRORS = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'not_allowed_token_type', 'no_permission', 'missing_scope', 'ekm_access_denied']);
/** A Slack error code is lowercase snake case; anything else is not repeated. */
const SLACK_CODE = /^[a-z][a-z0-9_]{0,63}$/;

export function slackCallFailureOf(error: unknown): SlackCallFailure {
  if (error instanceof WebAPIRateLimitedError) return { kind: 'RATE_LIMITED', retryAfterSeconds: error.retryAfter };
  if (error instanceof WebAPIPlatformError) {
    const code = error.data.error;
    if (AUTH_ERRORS.has(code)) return { kind: 'AUTH' };
    if (code === 'ratelimited') return { kind: 'RATE_LIMITED', retryAfterSeconds: 1 };
    return { kind: 'PLATFORM', error: SLACK_CODE.test(code) ? code : 'unknown_error' };
  }
  return { kind: 'UNAVAILABLE' };
}

/**
 * Builds the SDK's Web API clients for a token, one per call site: no retries (the scheduler retries, and a 429 is honoured by rescheduling at its Retry-After,
 * ADR-0054 §8), rate-limited calls rejected at once instead of waited for inside a request, and a silent logger.
 */
export class SlackWebClients {
  constructor(private readonly options: SlackWebClientsOptions) {}

  for(token: string): WebClient {
    return new WebClient(token, {
      slackApiUrl: this.options.apiUrl,
      timeout: this.options.timeoutMs,
      retryConfig: { retries: 0 },
      rejectRateLimitedCalls: true,
      logger: SILENT,
      logLevel: LogLevel.ERROR,
    });
  }
}
