import { isError } from 'h3';
import type { H3Event } from 'h3';
import { LOGIN_ERROR_CODES, SESSION_ENDED } from '../../shared/utils/login-error-codes';
import { oidcCallbackQuery, statesMatch } from './login-flow';
import { loginPage } from './panel-session';
import { callApi } from './tasuke';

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

/** The code of a BFF answer, when it has one. */
const codeOf = (data: unknown): string | undefined => {
  const code = (data as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
};

/**
 * Why a link sends the agent to the login. `callApi` answers every end of the panel session with a 401: an ended session (`SESSION_ENDED`), and a suspended organization,
 * which the API says with a 403 `TENANT_SUSPENDED` that `callApi` turns into a 401 with that code once it cleared the session. A 401 with a reason the login page has words
 * for (`LOGIN_ERROR_CODES`) keeps it; one without a code, or with any other, reads as an ended session, so a code from outside is never reflected.
 */
export const loginCodeOf = (code: string | undefined): string => (code !== undefined && LOGIN_ERROR_CODES.includes(code) ? code : SESSION_ENDED);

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
  const parsed = oidcCallbackQuery.safeParse(received);
  if (!parsed.success || !statesMatch(expected, parsed.data.state)) {
    console.warn('identity_link_failed reason=state_mismatch');
    return sendRedirect(event, profileLinkPage('LINK_STATE_INVALID'), 303);
  }
  const { state, code } = parsed.data;
  try {
    await callApi(event, (client, options) => client.profileCompleteLink({ state, code }, options));
  } catch (error) {
    if (!isError(error)) {
      console.warn('identity_link_failed reason=bff_fault'); // a fault of the BFF itself, not an answer of the API: said as UNKNOWN
      return sendRedirect(event, profileLinkPage('UNKNOWN'), 303);
    }
    const code = codeOf(error.data);
    if (error.statusCode === 401) return sendRedirect(event, loginPage(loginCodeOf(code)), 303);
    const refused = code !== undefined && LINK_CODES.has(code) ? code : 'UNKNOWN';
    console.warn(`identity_link_failed reason=${refused}`);
    return sendRedirect(event, profileLinkPage(refused), 303);
  }
  return sendRedirect(event, profileLinkPage('LINKED'), 303);
}
