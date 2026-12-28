import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { DEFAULT_TENANT_NAME } from '../../kernel/default-tenant.js';

/**
 * How requests are resolved to a tenant (ADR-0030). `single`, the default, is the self-hosted installation: one hidden default tenant, so today's
 * environment keeps working unchanged. `hosted` (S9) is the multi-organization service: there is no default tenant, and every sign-in names its organization
 * (the panel sends the slug of its subdomain); a request that names none signs in nowhere.
 */
export const TenancyMode = {
  SINGLE: 'single',
  HOSTED: 'hosted',
} as const;
export type TenancyMode = (typeof TenancyMode)[keyof typeof TenancyMode];

export interface TenancyConfig {
  readonly mode: TenancyMode;
  /** Subdomains this installation reserves on top of the built-in list (decision of 2026-10-09): no tenant may take them. */
  readonly reservedSlugs: readonly string[];
  /**
   * `TENANT_DEFAULT_NAME` (optional): the name the default tenant of single mode is created with, shown to its agents (`GET /v1/me`). Unset or empty:
   * "Default organization". Trimmed, 1 to 100 characters, like every tenant name; a default tenant that already exists keeps its name.
   */
  readonly defaultTenantName: string;
  /**
   * `PANEL_BASE_URL` (F82), hosted mode only and required there: the origin of the hosted panel's base domain (`https://desk.example.com`, no trailing slash). Each
   * organization's panel is `<scheme>://<slug>.<base host>[:port]`, the only origin an OIDC sign-in of that organization may return to. Single mode does not read it.
   */
  readonly panelBaseUrl?: string;
}

const VARIABLE = { mode: 'TENANCY_MODE', reservedSlugs: 'TENANT_RESERVED_SLUGS', defaultTenantName: 'TENANT_DEFAULT_NAME', panelBaseUrl: 'PANEL_BASE_URL' } as const;
const MAX_TENANT_NAME = 100;
/**
 * What single mode seeds into the default tenant from the environment (ADR-0046 §10, the first admin) and the one public address of a self-hosted installation
 * (`PUBLIC_URL`, ADR-0052), with the one for its customers (`CUSTOMER_PUBLIC_URL`, ADR-0170 §8) and the domains of its status pages (`STATUS_PUBLIC_URLS`, ADR-0173 §8) and of its academy portals (`ACADEMY_PUBLIC_URLS`, ADR-0176 §2): hosted mode has no
 * default tenant and serves each organization on its own subdomain, so a deployment that sets any of them fails the boot instead of losing them silently.
 */
const DEFAULT_TENANT_VARIABLES = ['AGENT_IDENTITY_PROVIDERS', 'BOOTSTRAP_ADMIN_PROVIDER', 'BOOTSTRAP_ADMIN_SUBJECT', 'BOOTSTRAP_ADMIN_NAME', 'BOOTSTRAP_ADMIN_EMAIL', 'PUBLIC_URL', 'CUSTOMER_PUBLIC_URL', 'STATUS_PUBLIC_URLS', 'ACADEMY_PUBLIC_URLS'] as const;
const MODES: ReadonlySet<string> = new Set(Object.values(TenancyMode));
/** A lowercase DNS label (RFC 1123), the shape of a tenant slug. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Unset or empty: single. Anything that is not a known mode fails the boot, naming the variable only. */
function parseMode(env: NodeJS.ProcessEnv): TenancyMode {
  const raw = env[VARIABLE.mode]?.trim() ?? '';
  if (raw === '') return TenancyMode.SINGLE;
  if (!MODES.has(raw)) throw new InvalidEnvironmentError([VARIABLE.mode]);
  return raw as TenancyMode;
}

/** Comma-separated lowercase DNS labels; unset or empty: none. A bad entry fails the boot, naming its position, never its value. */
function parseReservedSlugs(env: NodeJS.ProcessEnv): readonly string[] {
  const raw = env[VARIABLE.reservedSlugs]?.trim() ?? '';
  if (raw === '') return [];
  const labels = raw.split(',').map((entry) => entry.trim());
  labels.forEach((label, index) => {
    if (!DNS_LABEL.test(label)) throw new InvalidEnvironmentError([VARIABLE.reservedSlugs], `entry ${index + 1}`);
  });
  return [...new Set(labels)];
}

/** Unset or empty: the built-in name. Blank after trimming, or longer than 100 characters, fails the boot, naming the variable only. */
function parseDefaultTenantName(env: NodeJS.ProcessEnv): string {
  const raw = env[VARIABLE.defaultTenantName];
  if (raw === undefined || raw === '') return DEFAULT_TENANT_NAME;
  const name = raw.trim();
  if (name.length < 1 || name.length > MAX_TENANT_NAME) throw new InvalidEnvironmentError([VARIABLE.defaultTenantName]);
  return name;
}

/** Hosted mode: every variable of the default tenant that is set (not blank) fails the boot, named, never its value. */
function refuseDefaultTenantVariables(env: NodeJS.ProcessEnv): void {
  const set = DEFAULT_TENANT_VARIABLES.filter((variable) => (env[variable]?.trim() ?? '') !== '');
  if (set.length > 0) throw new InvalidEnvironmentError(set);
}

/**
 * Hosted mode: required. An origin only (no path but `/`, no credentials, query or fragment), https or plain http on this machine (local development), the same rule as
 * the panel's `NUXT_PANEL_BASE_URL`. Anything else fails the boot naming the variable only.
 */
function parsePanelBaseUrl(env: NodeJS.ProcessEnv): string {
  const raw = env[VARIABLE.panelBaseUrl]?.trim() ?? '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidEnvironmentError([VARIABLE.panelBaseUrl]);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'));
  const originOnly = url.username === '' && url.password === '' && url.pathname === '/' && url.search === '' && url.hash === '' && !raw.includes('?') && !raw.includes('#');
  if (!secure || !originOnly) throw new InvalidEnvironmentError([VARIABLE.panelBaseUrl]);
  return url.origin;
}

export function parseTenancyEnv(env: NodeJS.ProcessEnv): TenancyConfig {
  const mode = parseMode(env);
  if (mode === TenancyMode.HOSTED) refuseDefaultTenantVariables(env);
  const common = { mode, reservedSlugs: parseReservedSlugs(env), defaultTenantName: parseDefaultTenantName(env) };
  return mode === TenancyMode.HOSTED ? { ...common, panelBaseUrl: parsePanelBaseUrl(env) } : common;
}

/**
 * F82: the origin of an organization's hosted panel, `<scheme>://<slug>.<base host>[:port]`, built from the configured base and the slug, never from a request. Lower case,
 * as a browser writes a host (F84), so it compares with the origin of a URL.
 */
export function panelOriginOf(panelBaseUrl: string, slug: string): string {
  const base = new URL(panelBaseUrl);
  return `${base.protocol}//${slug.toLowerCase()}.${base.host}`;
}

/** What a redirect URI of an OIDC sign-in must satisfy beyond the provider's list: nothing more (single mode), the organization's panel origin, or nothing at all when that origin cannot be built. */
export type RedirectOriginRule = { readonly kind: 'ANY' } | { readonly kind: 'ORIGIN'; readonly origin: string } | { readonly kind: 'UNAVAILABLE' };

/**
 * F82, F84: in hosted mode the browser may come back only to the panel subdomain of the organization the sign-in named. When that origin cannot be built (no organization,
 * no or a broken panel base: the boot and the sign-in refuse both before this, so it is a fault), the rule fails closed instead of skipping the check.
 */
export function redirectOriginRuleOf(config: TenancyConfig, slug: string | undefined): RedirectOriginRule {
  if (config.mode !== TenancyMode.HOSTED) return { kind: 'ANY' };
  if (config.panelBaseUrl === undefined || slug === undefined) return { kind: 'UNAVAILABLE' };
  try {
    return { kind: 'ORIGIN', origin: panelOriginOf(config.panelBaseUrl, slug) };
  } catch {
    return { kind: 'UNAVAILABLE' };
  }
}

/** Typed `tenancy` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const tenancyConfig = registerAs('tenancy', (): TenancyConfig => parseTenancyEnv(process.env));
