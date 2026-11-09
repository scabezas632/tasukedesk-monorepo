import { configuredPanelOrigin } from './config-values';
import type { PanelAddressConfig } from './config-values';
import type { PanelContext } from './panel-context';
import { parsePanelBaseUrl } from './panel-tenancy';

/** The organization a panel session was opened in (S9): its id and slug, from `GET /v1/me` at sign-in, kept in the sealed part of the session. */
export interface SessionTenant {
  readonly id: string;
  readonly slug: string;
}

declare module '#auth-utils' {
  interface SecureSessionData {
    /** S9: the organization of the session; absent in a session opened before it was stored. */
    tenant?: SessionTenant;
  }
}

/** The organization of `GET /v1/me`'s agent; `undefined` when the answer carries none. */
export function sessionTenantOf(me: unknown): SessionTenant | undefined {
  const tenant = typeof me === 'object' && me !== null ? (me as { tenant?: unknown }).tenant : undefined;
  if (typeof tenant !== 'object' || tenant === null) return undefined;
  const { id, slug } = tenant as { id?: unknown; slug?: unknown };
  return typeof id === 'string' && typeof slug === 'string' ? { id, slug } : undefined;
}

/**
 * Whether a session may be used on this request (S9). Single mode stores the organization but never compares it. A hosted panel serves a session only on the subdomain of
 * its own organization: one of another organization, one with none, and any session where no organization is served are not this panel's.
 */
export function sessionBelongsHere(panel: PanelContext, tenant: SessionTenant | undefined): boolean {
  if (panel.mode === 'SINGLE') return true;
  return panel.host === 'ORGANIZATION' && tenant !== undefined && tenant.slug === panel.organization.slug;
}

/**
 * The cookies of the panel by their plain names (F83d: the one place they are written), each with the path it has on local http. On an https panel each one is named with
 * the `__Host-` prefix and lives on `/` (`panelCookieName`).
 */
export const PANEL_COOKIES = {
  /** nuxt-auth-utils' sealed session. */
  session: { name: 'nuxt-session', path: '/' },
  /** The state of a bridge sign-in (`loginStateSession`). */
  loginState: { name: 'tasuke-login', path: '/api/auth' },
  /** The state of a code-flow sign-in (`oidcStateSession`). */
  oidcState: { name: 'tasuke-oidc', path: '/auth/oidc' },
  /** The CSRF token of one MCP consent (`mcpConsentSession`, ADR-0103 §2), named after its transaction. */
  mcpConsent: { name: 'tasuke-mcp-consent', path: '/' },
} as const;

/** The name of the panel's session cookie for this configuration: what the session plugin gives nuxt-auth-utils and what the auth gate takes out of a request. */
export function panelSessionCookieName(config: PanelAddressConfig): string {
  return panelCookieName(PANEL_COOKIES.session.name, config);
}

/**
 * The name of a cookie of the panel (S9): with the `__Host-` prefix whenever the configured public address is https (the cookie is then Secure, on `/`, without a Domain, so no
 * other subdomain can set or read it); today's name otherwise (local http development, or no address configured).
 */
export function panelCookieName(name: string, config: PanelAddressConfig): string {
  return securePanel(config) ? `__Host-${name}` : name;
}

/**
 * Whether a cookie of the panel is `Secure`, decided as the session cookie is: always on an https panel (its `__Host-` name requires it), else as the session's
 * own setting says (`session.cookie.secure`: Secure in a production build, `NUXT_SESSION_COOKIE_SECURE` otherwise), so local http development keeps working.
 */
export function panelCookieSecure(config: PanelAddressConfig & { readonly session?: { readonly cookie?: false | { readonly secure?: unknown } } }): boolean {
  const cookie = config.session?.cookie;
  return securePanel(config) || (cookie !== undefined && cookie !== false && cookie.secure === true);
}

/** Whether the configured public address of the panel is https: the base URL, else the origin, else `PUBLIC_URL` (ADR-0052). */
export function securePanel(config: PanelAddressConfig): boolean {
  const address = parsePanelBaseUrl(config.panelBaseUrl)?.origin ?? configuredPanelOrigin(config);
  return address?.startsWith('https:') === true;
}
