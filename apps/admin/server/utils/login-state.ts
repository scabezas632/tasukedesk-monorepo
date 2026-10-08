import type { H3Event } from 'h3';

/**
 * The sealed, short-lived cookie that ties a callback to the login this browser started. `SameSite=None; Secure`: the identity provider hands the token over
 * with a cross-site form POST (the bridge contract, docs/09), and a Lax cookie would not be sent with it. The cookie holds a random state only; it grants nothing
 * by itself (the callback still needs a token the provider signed) and it is cleared on first use.
 */
export const loginStateSession = (event: H3Event) =>
  useSession<{ state?: string }>(event, {
    name: 'tasuke-login',
    password: useRuntimeConfig(event).session.password,
    maxAge: 600,
    cookie: { httpOnly: true, secure: true, sameSite: 'none', path: '/api/auth' },
  });
