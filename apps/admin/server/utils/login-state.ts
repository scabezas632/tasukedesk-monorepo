import type { H3Event } from 'h3';
import type { McpSignInMarker } from './mcp-authorization';
import { PANEL_COOKIES, panelCookieName, securePanel } from './session-tenant';

/**
 * The sealed, short-lived cookie that ties a callback to the login this browser started. `SameSite=None; Secure`: the identity provider hands the token over
 * with a cross-site form POST (the bridge contract, docs/09), and a Lax cookie would not be sent with it. The cookie holds a random state and, T18, the page the sign-in was started
 * for (`returnTo`, already checked); it grants nothing by itself (the callback still needs a token the provider signed) and it is cleared on first use.
 */
export const loginStateSession = (event: H3Event) =>
  // ADR-0103 §2: a bridge sign-in started for an MCP authorization also seals its marker, bound to its state (`mcpMarkerOf`). The provider's form POST is cross-site, so the
  // API's `SameSite=Lax` binding cookie does not come with it: the marker carries this browser's binding.
  useSession<{ state?: string; returnTo?: string; mcp?: McpSignInMarker }>(event, {
    // S9: `__Host-tasuke-login` on an https panel (Secure, on `/`, no Domain: no other subdomain can set or read it); today's name and path on local http.
    name: panelCookieName(PANEL_COOKIES.loginState.name, useRuntimeConfig(event)),
    password: useRuntimeConfig(event).session.password,
    maxAge: 600,
    cookie: { httpOnly: true, secure: true, sameSite: 'none', path: securePanel(useRuntimeConfig(event)) ? '/' : PANEL_COOKIES.loginState.path },
  });
