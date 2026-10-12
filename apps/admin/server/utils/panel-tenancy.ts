import { isOrganizationSlug } from '../../shared/utils/organization-slug';
import { parsePanelOrigin, parsePublicUrl, publicUrlOf } from './config-values';
import type { PanelAddressConfig } from './config-values';

/**
 * S9: the panel of a hosted installation serves every organization from a subdomain of one base domain (`NUXT_PANEL_BASE_URL`, e.g. `https://desk.example.com`):
 * `acme.desk.example.com` is the organization `acme`, the bare base domain shows the form that sends a person to their organization's address. Pure functions: the
 * configuration and the `Host` header in, a decision out.
 */

const BASE_URL_RULE =
  'Invalid configuration: NUXT_PANEL_BASE_URL must be an https URL of a domain without a path, query or credentials (http only on localhost or 127.0.0.1), for example https://desk.example.com';

const LOOPBACK = new Set(['localhost', '127.0.0.1']);
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * `NUXT_PANEL_BASE_URL`. Blank or unset is single mode (today's panel). A value must be an https URL of a domain, with nothing after the host: plain http is allowed only on this
 * machine (development), and an address other than 127.0.0.1 cannot have subdomains. A bad value fails naming the variable and the rule, never the value.
 */
export function parsePanelBaseUrl(raw: unknown): URL | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new Error(BASE_URL_RULE);
  const text = raw.trim();
  if (text === '') return undefined;
  if (!URL.canParse(text)) throw new Error(BASE_URL_RULE);
  const url = new URL(text);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  const bare = url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '' && url.password === '';
  const domain = !url.hostname.startsWith('[') && (!IPV4.test(url.hostname) || url.hostname === '127.0.0.1');
  if (!secure || !bare || !domain) throw new Error(BASE_URL_RULE);
  return new URL(url.origin);
}

/**
 * The ways to name the panel's public address: the base URL names every organization's subdomain (hosted), the origin or `PUBLIC_URL` (ADR-0052) a single panel, so the
 * base URL excludes both. The origin may sit next to `PUBLIC_URL` and wins over it. Checked at boot, each value validated.
 */
export function assertOnePanelAddress(config: PanelAddressConfig): void {
  const base = parsePanelBaseUrl(config.panelBaseUrl);
  const origin = parsePanelOrigin(config.panelOrigin);
  const publicUrl = parsePublicUrl(publicUrlOf(config));
  if (base !== undefined && origin !== undefined) throw new Error('Invalid configuration: NUXT_PANEL_BASE_URL and NUXT_PANEL_ORIGIN cannot both be set');
  if (base !== undefined && publicUrl !== undefined) throw new Error('Invalid configuration: PUBLIC_URL and NUXT_PANEL_BASE_URL cannot both be set');
}

/** What the `Host` of a request names under the base domain: the base itself, exactly one organization's label, or anything else. */
export type PanelHost = { readonly kind: 'BASE' } | { readonly kind: 'ORGANIZATION'; readonly slug: string } | { readonly kind: 'FOREIGN' };

const FOREIGN: PanelHost = { kind: 'FOREIGN' };
const DEFAULT_PORTS: Readonly<Record<string, string>> = { 'https:': '443', 'http:': '80' };

/**
 * The `Host` header against the base URL (S9). Only `Host` counts: `X-Forwarded-Host` is never read, so the proxy in front of the panel must preserve `Host` (docs/09). The port
 * must be the base URL's (the default one may be written or not); the name must be the base domain or exactly one DNS label under it.
 */
export function parsePanelHost(host: string | undefined, base: URL): PanelHost {
  if (host === undefined || host === '' || /[@/\\?#\s]/.test(host)) return FOREIGN;
  const match = /^([^:]+)(?::(\d+))?$/.exec(host.toLowerCase());
  if (match === null) return FOREIGN;
  const [, name = '', rawPort] = match;
  const defaultPort = DEFAULT_PORTS[base.protocol];
  const port = rawPort === undefined || rawPort === defaultPort ? '' : rawPort;
  if (port !== base.port) return FOREIGN;
  if (name === base.hostname) return { kind: 'BASE' };
  const suffix = `.${base.hostname}`;
  if (!name.endsWith(suffix)) return FOREIGN;
  const label = name.slice(0, -suffix.length);
  return isOrganizationSlug(label) ? { kind: 'ORGANIZATION', slug: label } : FOREIGN;
}

/** The public origin of an organization's panel, rebuilt from the configuration and the slug: never the `Host` the request brought. */
export const organizationOrigin = (base: URL, slug: string): string => `${base.protocol}//${slug.toLowerCase()}.${base.host}`;
