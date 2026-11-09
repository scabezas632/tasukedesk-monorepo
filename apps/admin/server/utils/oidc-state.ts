import type { H3Event } from 'h3';
import type { McpSignInMarker } from './mcp-authorization';
import { PANEL_COOKIES, panelCookieName, securePanel } from './session-tenant';

/**
 * The sealed, short-lived cookie that ties the return of a code-flow sign-in to the browser that started it: it holds the `state` of the API's attempt and, T18, the page the sign-in
 * was started for (`returnTo`, already checked), and it is cleared on first use. The provider sends the browser back with a top-level GET navigation, which a `SameSite=Lax` cookie accompanies, so it needs none of the `None` of the
 * bridge's cookie. Its path is the callback's alone. It lives as long as the API's attempt (10 minutes).
 */
export const oidcStateSession = (event: H3Event) =>
  // T4: also the slug of the provider the sign-in started with and whether it was an invitation, so a failed return knows where to land (never the invitation's value).
  // ADR-0102 §4.4: `link` marks the attempt of a signed-in agent linking another identity, which the callback finishes for that agent instead of opening a session.
  // ADR-0103 §2: a sign-in started for an MCP authorization also seals its marker (the transaction and this browser's binding), bound to its state (`mcpMarkerOf`).
  useSession<{ state?: string; returnTo?: string; provider?: string; invitation?: boolean; link?: boolean; mcp?: McpSignInMarker }>(event, {
    // S9: `__Host-tasuke-oidc` on an https panel (Secure, on `/`, no Domain: no other subdomain can set or read it); today's name and path on local http.
    name: panelCookieName(PANEL_COOKIES.oidcState.name, useRuntimeConfig(event)),
    password: useRuntimeConfig(event).session.password,
    maxAge: 600,
    cookie: { httpOnly: true, secure: true, sameSite: 'lax', path: securePanel(useRuntimeConfig(event)) ? '/' : PANEL_COOKIES.oidcState.path },
  });
