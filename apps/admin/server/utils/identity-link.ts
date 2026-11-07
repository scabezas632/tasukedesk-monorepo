import type { H3Error, H3Event } from 'h3';
import { z } from 'zod';
import { statesMatch } from './login-flow';
import { loginPage } from './panel-session';
import { callApi } from './tasuke';

const query = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) });

/** The answers of a link the profile page has words for (`profile.access.link.<CODE>`); any other is `UNKNOWN`, so a code from outside is never reflected into a page. */
const LINK_CODES: ReadonlySet<string> = new Set([
  'IDENTITY_ALREADY_LINKED',
  'IDENTITY_LINK_REFUSED',
  'SIGN_IN_RESTART_REQUIRED',
  'RATE_LIMITED',
  'API_UNREACHABLE',
]);

/** Where the link lands: the profile page, with the outcome in words it knows (`LINKED`, a refusal's code, or `UNKNOWN`). */
export const profileLinkPage = (outcome: string): string => `/profile?${new URLSearchParams({ link: outcome }).toString()}`;

/**
 * ADR-0102 §4.4: the return of a link the signed-in agent started (`/api/me/identities/link`). The state must be the one this browser sealed (used once), then the API
 * redeems the code for the agent of THIS session: no session is opened and the panel session stays as it was. A cancelled or forged return, and every refusal, lands on
 * the profile with its code; an ended session lands on the login, as any other request. Neither the code nor the state is ever logged.
 */
export async function finishLink(event: H3Event, expected: string, received: Record<string, unknown>): Promise<void> {
  if (received.error !== undefined) {
    console.warn('identity_link_failed reason=provider_error');
    return sendRedirect(event, profileLinkPage('LINK_CANCELLED'), 303);
  }
  const parsed = query.safeParse(received);
  if (!parsed.success || !statesMatch(expected, parsed.data.state)) {
    console.warn('identity_link_failed reason=state_mismatch');
    return sendRedirect(event, profileLinkPage('LINK_STATE_INVALID'), 303);
  }
  const { state, code } = parsed.data;
  try {
    await callApi(event, (client, options) => client.profileCompleteLink({ state, code }, options));
  } catch (error) {
    const { statusCode, data } = error as H3Error<{ code?: unknown }>;
    if (statusCode === 401) return sendRedirect(event, loginPage(typeof data?.code === 'string' ? data.code : 'SESSION_ENDED'), 303);
    const refused = typeof data?.code === 'string' && LINK_CODES.has(data.code) ? data.code : 'UNKNOWN';
    console.warn(`identity_link_failed reason=${refused}`);
    return sendRedirect(event, profileLinkPage(refused), 303);
  }
  return sendRedirect(event, profileLinkPage('LINKED'), 303);
}
