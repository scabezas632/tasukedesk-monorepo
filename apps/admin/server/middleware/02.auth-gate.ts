import type { H3Event } from 'h3';
import { loginPageFor } from '../../shared/utils/return-to';
import { isOAuthDiscoveryPath } from '../utils/oauth-discovery-paths';
import { panelSessionCookieName, sessionBelongsHere } from '../utils/session-tenant';

/**
 * The only /api routes that answer without a session, each for a reason: the login page's data (`/api/auth/providers`), the start of a login (`/api/auth/login/<provider>`), the provider's
 * form POST (`/api/auth/callback`, cross-site by design and protected by its own `state`), nuxt-auth-utils' report of the session (`/api/_auth/session`, which only says whether there is one)
 * where the SPA is (`/api/organization`, S9: single mode, an organization's subdomain or the base domain) and the setup screen of a self-hosted installation (`/api/setup`, ADR-0052: whether
 * it waits for its first administrator, and the start of the claim, which carries the setup code) and the start of a sign-in from an agent invitation (`/api/invitation`,
 * ADR-0069 §6: the person has no account yet; the invitation is the credential), and the consent of an MCP authorization (`/api/oauth/transactions/<reference>` and its
 * sign-in, approval and denial, ADR-0103 §2: the agent may have no panel session, and must sign in through a provider anyway; the API's binding cookie of the transaction is
 * the credential).
 */
const PUBLIC_API = [
  /^\/api\/organization$/,
  /^\/api\/auth\/providers$/,
  /^\/api\/auth\/login\/[^/]+$/,
  /^\/api\/auth\/callback$/,
  /^\/api\/_auth\/session$/,
  /^\/api\/setup$/,
  /^\/api\/invitation$/,
  /^\/api\/oauth\/transactions\/[^/]+(\/(sign-in|approval|denial))?$/,
];
/**
 * The login page, the setup screen (ADR-0052: nobody can sign in yet), the invitation page (ADR-0069 §6: whoever opens it has no account yet), the page a provider of the code flow
 * sends the browser back to (a server route protected by its own sealed `state`), and the consent and error pages of an MCP authorization (ADR-0103 §2, §8). The OAuth
 * discovery documents the panel forwards to the API (`isOAuthDiscoveryPath`, ADR-0103 §8) are public metadata too: a browser that opens one reads it.
 */
const PUBLIC_PAGES = new Set(['/login', '/setup', '/invitation', '/auth/oidc/callback', '/oauth/consent', '/oauth/error']);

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
  // S9: a session is this subdomain's only when it belongs to its organization (and carries one); any other is cleared here, and the request goes on as an anonymous one.
  if (panel.mode === 'HOSTED') {
    const current = await getUserSession(event);
    if (current.user !== undefined && !sessionBelongsHere(panel, current.secure?.tenant)) {
      console.warn('session_cleared reason=organization_mismatch');
      await endSession(event);
      forgetSessionCookie(event); // h3 would read the cleared session again from the request's own cookie
    }
  }
  const { pathname, search } = getRequestURL(event);
  if (pathname.startsWith('/api/')) {
    if (PUBLIC_API.some((pattern) => pattern.test(pathname))) return;
    const session = await getUserSession(event);
    if (session.user === undefined) throw createError({ statusCode: 401, data: { code: 'AUTHENTICATION_REQUIRED' } });
    return;
  }
  const navigation = event.method === 'GET' && getRequestHeader(event, 'sec-fetch-mode') === 'navigate' && (getRequestHeader(event, 'accept') ?? '').includes('text/html');
  if (!navigation || PUBLIC_PAGES.has(pathname) || isOAuthDiscoveryPath(pathname)) return;
  // T18: the login page names the page asked for (a Slack link, a bookmark), so the sign-in lands back there; the browser keeps the fragment across the redirect.
  if ((await getUserSession(event)).user === undefined) return sendRedirect(event, loginPageFor(`${pathname}${search}`), 302);
});

/** Takes the session cookie out of this request's `Cookie` header, so every later reader of the session (the routes, nuxt-auth-utils' report) sees none. */
function forgetSessionCookie(event: H3Event): void {
  const name = panelSessionCookieName(useRuntimeConfig(event));
  const header = event.node.req.headers.cookie;
  if (header === undefined) return;
  event.node.req.headers.cookie = header
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => pair !== '' && !pair.startsWith(`${name}=`))
    .join('; ');
}
