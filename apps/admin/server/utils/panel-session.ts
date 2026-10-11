import { TasukeApiError, createClient } from '@tasuke/sdk';
import type { AgentSession } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { panelContextOf } from './panel-context';
import { sessionBelongsHere, sessionTenantOf } from './session-tenant';

/** Where the browser lands when a sign-in fails: the login page, with the reason as a code the page has copy for. */
export function loginPage(code: string, retryAfterSeconds?: number): string {
  const query = new URLSearchParams({ error: code });
  if (retryAfterSeconds !== undefined) query.set('retry', String(retryAfterSeconds));
  return `/login?${query.toString()}`;
}

/**
 * The end of every sign-in, whichever door opened the API session (the bridge's `POST /v1/auth/sessions` or the code flow's `POST /v1/auth/oidc/sessions`, ADR-0040): it reads who
 * signed in, seals that and the tokens in the panel session and sends the browser in. Any failure ends the API session it was given (nobody would hold its refresh token any more)
 * and sends the browser back to the login page with the reason. `open` is the call that opens the session; its failures are reasons too. Logs carry a constant key and the code only.
 */
export async function finishSignIn(event: H3Event, open: () => Promise<AgentSession>): Promise<void> {
  const address = clientAddressOf(event);
  /** The refresh token of the API session once it is open: from then on a failure has to end that session. */
  let openedRefreshToken: string | undefined;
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
    if (me.kind !== 'AGENT') throw new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' });
    // S9: the session belongs to the agent's organization. A hosted panel opens it only on that organization's subdomain (the API was asked for this one, so another answer is
    // a fault somewhere): it fails like any refused sign-in, and the API session it opened is ended below.
    const tenant = sessionTenantOf(me);
    if (!sessionBelongsHere(panelContextOf(event), tenant)) {
      console.warn('login_failed reason=organization_mismatch');
      throw new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' });
    }
    await replaceUserSession(event, { user: { id: me.id, displayName: me.displayName }, secure: { ...tokens, ...(tenant === undefined ? {} : { tenant }) } });
    await sendRedirect(event, '/', 303);
  } catch (error) {
    // The API session exists from the moment it was opened. If anything after that failed, nobody holds its refresh token any more: end it now instead of leaving it alive until it
    // idles out. Best effort: the user is sent back with the reason either way.
    if (openedRefreshToken !== undefined) await revokeQuietly(openedRefreshToken, address);
    const code = loginFailureCode(error);
    console.warn(`login_failed code=${code}`);
    await sendRedirect(event, loginPage(code, error instanceof TasukeApiError ? error.retryAfterSeconds : undefined), 303);
  }
}
