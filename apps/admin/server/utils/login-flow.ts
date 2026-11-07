import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** 256 random bits, URL-safe: it travels in a query string to the provider and comes back in a form field. */
export const newLoginState = (): string => randomBytes(32).toString('base64url');

/** The address the browser is sent to at the provider: its own `ssoUrl` plus `state` and the panel callback it must hand the token to. */
export function ssoRedirectUrl(ssoUrl: string, state: string, callbackUrl: string): string {
  const url = new URL(ssoUrl);
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', callbackUrl);
  return url.toString();
}

/** Constant-time comparison of the state that came back with the one the browser was given. An empty state proves nothing. */
export function statesMatch(expected: string, received: string | undefined): boolean {
  if (expected === '' || received === undefined) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What a provider of the code flow hands back to `/auth/oidc/callback`, for a sign-in and for a link alike (ADR-0040, ADR-0102 §4.4): bounded, never logged. */
export const oidcCallbackQuery = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) });

/** The page of the panel an identity provider of the code flow sends the browser back to (`redirectUri`): it must be registered at the provider and in the API exactly (docs/09). */
export const oidcCallbackUrl = (panelOrigin: string): string => `${panelOrigin}/auth/oidc/callback`;

/**
 * The `state` of the sign-in attempt the API opened, read from the authorization URL it built. The panel keeps it in a sealed cookie of this browser, so the return is accepted
 * only in the browser that started it (login CSRF); the API checks it again against its single-use attempt.
 */
export function authorizationState(authorizationUrl: string): string | undefined {
  if (!URL.canParse(authorizationUrl)) return undefined;
  const state = new URL(authorizationUrl).searchParams.get('state');
  return state === null || state === '' ? undefined : state;
}
