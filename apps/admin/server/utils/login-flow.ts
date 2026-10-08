import { randomBytes, timingSafeEqual } from 'node:crypto';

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
