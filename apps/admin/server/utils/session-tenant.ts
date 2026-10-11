import { parsePanelOrigin } from './config-values';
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
 * The name of a cookie of the panel (S9): with the `__Host-` prefix whenever the configured public address is https (the cookie is then Secure, on `/`, without a Domain, so no
 * other subdomain can set or read it); today's name otherwise (local http development, or no address configured).
 */
export function panelCookieName(name: string, config: { readonly panelBaseUrl: unknown; readonly panelOrigin: unknown }): string {
  return securePanel(config) ? `__Host-${name}` : name;
}

/** Whether the configured public address of the panel is https. */
export function securePanel(config: { readonly panelBaseUrl: unknown; readonly panelOrigin: unknown }): boolean {
  const address = parsePanelBaseUrl(config.panelBaseUrl)?.origin ?? parsePanelOrigin(config.panelOrigin);
  return address?.startsWith('https:') === true;
}
