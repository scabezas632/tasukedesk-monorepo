/** Routes that work without a session: the login page's data, the start of a login and the provider's callback. `/api/_auth/session` only reports the session. */
const PUBLIC_API = [/^\/api\/auth\/providers$/, /^\/api\/auth\/login\/[^/]+$/, /^\/api\/auth\/callback$/, /^\/api\/_auth\/session$/];
const PUBLIC_PAGES = new Set(['/login']);

/**
 * The protection of the panel is here, on the server, not in the client router: an anonymous request for a BFF route is a 401 and an anonymous browser navigation
 * is sent to /login before the SPA shell is served. (Every BFF route also calls `requireUserSession`.)
 */
export default defineEventHandler(async (event) => {
  const { pathname } = getRequestURL(event);
  if (pathname.startsWith('/api/')) {
    if (PUBLIC_API.some((pattern) => pattern.test(pathname))) return;
    const session = await getUserSession(event);
    if (session.user === undefined) throw createError({ statusCode: 401, data: { code: 'AUTHENTICATION_REQUIRED' } });
    return;
  }
  const navigation = event.method === 'GET' && getRequestHeader(event, 'sec-fetch-mode') === 'navigate' && (getRequestHeader(event, 'accept') ?? '').includes('text/html');
  if (!navigation || PUBLIC_PAGES.has(pathname)) return;
  if ((await getUserSession(event)).user === undefined) return sendRedirect(event, '/login', 302);
});
