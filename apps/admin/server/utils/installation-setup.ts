import { TasukeApiError } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { isCodeFlow } from './agent-providers';
import type { CodeFlowProvider } from './agent-providers';

/**
 * ADR-0052 §4: the «Configurar Tasuke» screen of a self-hosted panel (single mode only). The first administrator is claimed by a person who types the setup code the API wrote
 * to its log and signs in with a provider of the code flow: only those can carry the code to the API (a bridge is configured with `BOOTSTRAP_ADMIN_*` instead).
 */

/** The providers the setup screen offers: the code-flow ones of the login page, name and label only. */
export async function setupProviders(event: H3Event): Promise<readonly CodeFlowProvider[]> {
  return (await signInProviders(event)).filter(isCodeFlow);
}

/** A hosted panel has no installation to set up: its routes answer 404, as a route that does not exist. */
export function refuseOnHostedPanel(event: H3Event): void {
  if (panelContextOf(event).mode === 'HOSTED') throw createError({ statusCode: 404, data: { code: 'NOT_FOUND' } });
}

/**
 * What a refused start of a claim says to the screen: the API's generic 401 is the code (the only part of the start the person typed), its brake is passed on with
 * `Retry-After`, an API that cannot be reached is said so; anything else is unknown. Never the code itself.
 */
export function setupFailure(event: H3Event, error: unknown): never {
  // 400, never 401: the SPA reads any 401 as an ended session and leaves for the login page.
  if (error instanceof TasukeApiError && error.status === 401) throw createError({ statusCode: 400, data: { code: 'SETUP_CODE_INVALID' } });
  if (error instanceof TasukeApiError && error.status === 429) {
    if (error.retryAfterSeconds !== undefined) setResponseHeader(event, 'Retry-After', error.retryAfterSeconds);
    throw createError({ statusCode: 429, data: { code: 'RATE_LIMITED' } });
  }
  const code = loginFailureCode(error);
  throw createError({ statusCode: code === 'API_UNREACHABLE' ? 503 : 502, data: { code } });
}
