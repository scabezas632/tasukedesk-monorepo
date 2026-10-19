import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { loginFailureCode } from './problem';

/**
 * ADR-0069 §3, §6: the link an administrator hands to an agent. The value goes in the fragment, which the browser never sends (no access log, proxy or `Referer` sees it); the
 * provider the invitation is bound to goes in the query, so the page starts the sign-in without a lookup. The slug is not a secret.
 */
export function invitationLink(panelOrigin: string, provider: string, value: string): string {
  return `${panelOrigin}/invitation?${new URLSearchParams({ provider }).toString()}#${value}`;
}

/**
 * What a refused start with an invitation says to the page. The API answers an invitation that is unknown, expired, of another provider or of a deactivated agent with the generic
 * 401 of any failed sign-in (ADR-0069 §6): here it is `INVITATION_INVALID`, answered 400, never 401 (the SPA reads any 401 as an ended session). The brake is passed on with
 * `Retry-After`, an API that cannot be reached is said so; anything else is unknown. Never the value itself.
 */
export function invitationStartFailure(event: H3Event, error: unknown): never {
  if (error instanceof TasukeApiError && error.status === 401) throw createError({ statusCode: 400, data: { code: 'INVITATION_INVALID' } });
  if (error instanceof TasukeApiError && error.status === 429) {
    if (error.retryAfterSeconds !== undefined) setResponseHeader(event, 'Retry-After', error.retryAfterSeconds);
    throw createError({ statusCode: 429, data: { code: 'RATE_LIMITED' } });
  }
  const code = loginFailureCode(error);
  throw createError({ statusCode: code === 'API_UNREACHABLE' ? 503 : 502, data: { code } });
}

/**
 * The line logged for a refused start with an invitation: the status the API answered, or, when there is none, whether the API could not be reached or something failed here
 * (the same split `invitationStartFailure` answers as 503 and 502). Only that classification: never the message of the error, the value, the fragment or a person's data.
 */
export function invitationStartFailureLog(error: unknown): string {
  if (error instanceof TasukeApiError) return `invitation_start_failed status=${String(error.status)}`;
  return `invitation_start_failed cause=${error instanceof TasukeNetworkError ? 'api_unreachable' : 'unexpected'}`;
}
