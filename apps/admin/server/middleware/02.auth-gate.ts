/**
 * The only /api routes that answer without a session, each for a reason: the login page's data (`/api/auth/providers`), the start of a login (`/api/auth/login/<provider>`), the provider's
 * form POST (`/api/auth/callback`, cross-site by design and protected by its own `state`), nuxt-auth-utils' report of the session (`/api/_auth/session`, which only says whether there is one)
 * and where the SPA is (`/api/organization`, S9: single mode, an organization's subdomain or the base domain).
 */
const PUBLIC_API = [/^\/api\/organization$/, /^\/api\/auth\/providers$/, /^\/api\/auth\/login\/[^/]+$/, /^\/api\/auth\/callback$/, /^\/api\/_auth\/session$/];
/** The login page, and the page a provider of the code flow sends the browser back to (a server route protected by its own sealed `state`). */
const PUBLIC_PAGES = new Set(['/login', '/auth/oidc/callback']);

/**
 * THIS is the check that protects the panel, on the server and not in the client router: an anonymous request for any /api route that is not in `PUBLIC_API` (a route that does not exist
 * included) is a 401 before a handler runs, and an anonymous browser navigation is sent to /login before the SPA shell is served. Handlers do not each repeat it: the ones that talk to the API
 * for the agent go through `callApi`/`freshAccessToken`, which need the sealed tokens anyway, and logout reads the session with `getUserSession` ON PURPOSE (a logout of a session that
 * is already gone must still clear the cookie and answer 204). A test pins that every other route answers 401 to an anonymous caller.
 */
export default defineEventHandler(async (event) => {
  // S9: the base domain and a refused host serve no workspace; `00.organization` already answered every route of theirs but the public ones, and the SPA shows the form or the
  // page that says why instead of a login.
  const panel = panelContextOf(event);
  if (panel.mode === 'HOSTED' && panel.host !== 'ORGANIZATION') return;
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
