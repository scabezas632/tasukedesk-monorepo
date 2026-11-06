import { TasukeApiError, createClient } from '@tasuke/sdk';
import type { AgentSession } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { panelContextOf } from './panel-context';
import { safeReturnTo } from '../../shared/utils/return-to';
import { sessionBelongsHere, sessionTenantOf } from './session-tenant';
import { loginFailure } from './login-reference';
import { offersAccountChooser } from '../../shared/utils/login-reference';

/**
 * Where the browser lands when a sign-in fails: the login page, with the reason as a code the page has copy for. T18: the page the agent was going to rides along (`returnTo`, only a
 * safe one), so trying again still lands there. T4: a refused sign-in also carries its opaque `reference` (drawn and logged by the BFF) and, when it failed with a provider of the
 * code flow, that provider's slug (`provider`), so the page can offer «Probar con otra cuenta» with its account chooser. Neither says why the sign-in was refused.
 */
export function loginPage(code: string, retryAfterSeconds?: number, returnTo?: string, refused: { readonly reference?: string; readonly provider?: string } = {}): string {
  const query = new URLSearchParams({ error: code });
  if (retryAfterSeconds !== undefined) query.set('retry', String(retryAfterSeconds));
  if (refused.reference !== undefined) query.set('reference', refused.reference);
  if (refused.provider !== undefined) query.set('provider', refused.provider);
  const destination = safeReturnTo(returnTo);
  if (destination !== undefined) query.set('returnTo', destination);
  return `/login?${query.toString()}`;
}

/**
 * T4, proposal 5: where an invitation whose account is already another agent's lands: its own page, for the provider it was bound to, with the reason. The value of the invitation is
 * not there and is never kept (ADR-0069 §6): the page tells the person to open the link again, and never names or describes the other agent.
 */
export const invitationPage = (provider: string, code: string): string => `/invitation?${new URLSearchParams({ provider, error: code }).toString()}`;

/** What the start of a sign-in sealed about it, read back at its end (T4): the provider of a code-flow start and whether it was an invitation. */
export interface SealedSignInStart {
  readonly provider?: string;
  readonly invitation?: boolean;
}

/**
 * The end of every sign-in, whichever door opened the API session (the bridge's `POST /v1/auth/sessions` or the code flow's `POST /v1/auth/oidc/sessions`, ADR-0040): it reads who
 * signed in, seals that and the tokens in the panel session and sends the browser in. Any failure ends the API session it was given (nobody would hold its refresh token any more)
 * and sends the browser back to the login page with the reason. `open` is the call that opens the session; its failures are reasons too. Logs carry a constant key and the code only.
 * T18: `returnTo` is the page the sign-in was started for, read from the sealed state cookie (never from the provider's return) and checked again here; without a safe one, `/`.
 * T4: `attempt` is what the start sealed (the code-flow provider, an invitation), which picks where a failure lands; a refused sign-in logs its reference on the same line.
 */
export async function finishSignIn(event: H3Event, open: () => Promise<AgentSession>, returnTo?: string, attempt: SealedSignInStart = {}): Promise<void> {
  const address = clientAddressOf(event);
  /** The refresh token of the API session once it is open: from then on a failure has to end that session. */
  let openedRefreshToken: string | undefined;
  /** Why the BFF itself refused, for its log line only: the page says the same thing for every refusal. */
  let reason: string | undefined;
  try {
    const opened = await open();
    openedRefreshToken = opened.refreshToken;
    const now = Date.now();
    const tokens = {
      accessToken: opened.accessToken,
      accessTokenExpiresAt: now + opened.expiresIn * 1000,
      refreshToken: opened.refreshToken,
      sessionExpiresAt: Date.parse(opened.sessionExpiresAt),
    };
    const me = await createClient({ baseUrl: useRuntimeConfig(event).tasukeApiUrl, auth: { type: 'bearer', getToken: () => tokens.accessToken } }).meGet(forwardedFor(address));
    if (me.kind !== 'AGENT') {
      reason = 'not_an_agent';
      throw new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' });
    }
    // S9: the session belongs to the agent's organization. A hosted panel opens it only on that organization's subdomain (the API was asked for this one, so another answer is
    // a fault somewhere): it fails like any refused sign-in, and the API session it opened is ended below.
    const tenant = sessionTenantOf(me);
    if (!sessionBelongsHere(panelContextOf(event), tenant)) {
      reason = 'organization_mismatch';
      throw new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' });
    }
    await replaceUserSession(event, { user: { id: me.id, displayName: me.displayName }, secure: { ...tokens, ...(tenant === undefined ? {} : { tenant }) } });
    await sendRedirect(event, safeReturnTo(returnTo) ?? '/', 303);
  } catch (error) {
    // The API session exists from the moment it was opened. If anything after that failed, nobody holds its refresh token any more: end it now instead of leaving it alive until it
    // idles out. Best effort: the user is sent back with the reason either way.
    if (openedRefreshToken !== undefined) await revokeQuietly(openedRefreshToken, address);
    const code = loginFailureCode(error);
    const failure = loginFailure('login_failed', code, reason);
    console.warn(failure.line);
    await sendRedirect(event, failureDestination(code, error instanceof TasukeApiError ? error.retryAfterSeconds : undefined, returnTo, attempt, failure.reference), 303);
  }
}

/**
 * T4: an invitation whose account is already another agent's goes back to the invitation page; every other failure, of an invitation or not, goes to the login page as before. The
 * code alone decides whether the code-flow provider it failed with is named for the account chooser (`offersAccountChooser`); a bridge has none, the BFF sealed no provider for it.
 */
export function failureDestination(code: string, retryAfterSeconds: number | undefined, returnTo: string | undefined, attempt: SealedSignInStart, reference: string | undefined): string {
  if (code === 'IDENTITY_LINKED_TO_ANOTHER_AGENT' && attempt.invitation === true && attempt.provider !== undefined) return invitationPage(attempt.provider, code);
  const provider = offersAccountChooser(code) ? attempt.provider : undefined;
  return loginPage(code, retryAfterSeconds, returnTo, { ...(reference === undefined ? {} : { reference }), ...(provider === undefined ? {} : { provider }) });
}
