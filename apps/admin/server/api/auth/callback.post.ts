import { TasukeApiError, createClient } from '@tasuke/sdk';
import { z } from 'zod';
import { statesMatch } from '../../utils/login-flow';

const form = z.object({ state: z.string().min(1).max(256), subject_token: z.string().min(1).max(8192) });

/** Where the browser lands when a login fails: the login page, with the reason as a code the page has copy for. */
const loginPage = (code: string, retryAfterSeconds?: number): string => {
  const query = new URLSearchParams({ error: code });
  if (retryAfterSeconds !== undefined) query.set('retry', String(retryAfterSeconds));
  return `/login?${query.toString()}`;
};

/**
 * The identity provider hands the token over here with an auto-submitting form POST (OIDC form_post style, docs/09): `state` and `subject_token`. The state must be the
 * one this browser was given (sealed cookie, used once), then the token opens an API session (ADR-0040) and its tokens go into the sealed session; the browser gets only
 * a redirect. Cross-site by design, so it is outside the Origin check; the state is what protects it.
 */
export default defineEventHandler(async (event) => {
  const login = await loginStateSession(event);
  const expected = login.data.state ?? '';
  await login.clear();
  const parsed = form.safeParse(await readBody(event));
  if (!parsed.success || !statesMatch(expected, parsed.data.state)) {
    console.warn('login_failed reason=state_mismatch');
    return sendRedirect(event, loginPage('LOGIN_STATE_INVALID'), 303);
  }
  const address = clientAddressOf(event);
  /** The refresh token of the API session once it is open: from then on a failure has to end that session. */
  let openedRefreshToken: string | undefined;
  try {
    const opened = await sessionClient().authOpenSession({ subjectToken: parsed.data.subject_token }, forwardedFor(address));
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
    await replaceUserSession(event, { user: { id: me.id, displayName: me.displayName }, secure: tokens });
    return sendRedirect(event, '/', 303);
  } catch (error) {
    // The API session exists from the moment it was opened. If anything after that failed, nobody holds its refresh token any more: end it now instead of leaving it alive until it
    // idles out. Best effort: the user is sent back with the reason either way.
    if (openedRefreshToken !== undefined) await revokeQuietly(openedRefreshToken, address);
    const code = loginFailureCode(error);
    console.warn(`login_failed code=${code}`);
    return sendRedirect(event, loginPage(code, error instanceof TasukeApiError ? error.retryAfterSeconds : undefined), 303);
  }
});
