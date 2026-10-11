import type { H3Event } from 'h3';

/**
 * The sealed, short-lived cookie that ties the return of a code-flow sign-in to the browser that started it: it holds the `state` of the API's attempt and nothing else, and it is
 * cleared on first use. The provider sends the browser back with a top-level GET navigation, which a `SameSite=Lax` cookie accompanies, so it needs none of the `None` of the
 * bridge's cookie. Its path is the callback's alone. It lives as long as the API's attempt (10 minutes).
 */
export const oidcStateSession = (event: H3Event) =>
  useSession<{ state?: string }>(event, {
    name: 'tasuke-oidc',
    password: useRuntimeConfig(event).session.password,
    maxAge: 600,
    cookie: { httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/oidc' },
  });
