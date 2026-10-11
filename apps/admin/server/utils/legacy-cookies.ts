import { PANEL_COOKIES } from './session-tenant';

/**
 * F83c: the cookies an https panel used before the `__Host-` names (S9), each on the path it was set on. A browser that signed in before the upgrade keeps sending them
 * until they expire; the panel never reads them again.
 */
export const LEGACY_COOKIES = [PANEL_COOKIES.session, PANEL_COOKIES.loginState, PANEL_COOKIES.oidcState] as const;

/** What retiring the old cookies needs from the request, as functions: the decisions are tested without Nitro. */
export interface LegacyCookieSteps {
  /** Whether the panel names its cookies with `__Host-` (an https public address): only then are the old names old. */
  readonly hostPrefixed: boolean;
  /** The cookies the browser sent, by name. */
  readonly cookies: Readonly<Record<string, string>>;
  /** The refresh token of the API session an old session cookie holds, when it can still be unsealed (the same session password); may throw. */
  readonly refreshTokenOf: (sealed: string) => Promise<string | undefined>;
  /** Ends the API session of a refresh token, best effort. */
  readonly revoke: (refreshToken: string) => Promise<void>;
  /** Expires a cookie of this name on this path. */
  readonly expire: (name: string, path: string) => void;
}

/**
 * Expires every old cookie the browser sent, and ends the API session the old session cookie held when it can still be read; otherwise that session idles out in the API.
 * The cookies go whatever happens to the revocation. Agents of an upgraded panel sign in again once (docs/09).
 */
export async function retireLegacyCookies(steps: LegacyCookieSteps): Promise<void> {
  if (!steps.hostPrefixed) return;
  for (const { name, path } of LEGACY_COOKIES) {
    const value = steps.cookies[name];
    if (value === undefined) continue;
    steps.expire(name, path);
    if (name !== PANEL_COOKIES.session.name) continue;
    try {
      const refreshToken = await steps.refreshTokenOf(value);
      if (refreshToken !== undefined) await steps.revoke(refreshToken);
    } catch {
      console.warn('legacy_session_revocation_skipped'); // never the cookie or the error's message
    }
  }
}
