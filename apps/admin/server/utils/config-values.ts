import { parseAgentProviders } from './agent-providers';
import type { AgentProvider } from './agent-providers';

const MAX_TRUSTED_PROXY_HOPS = 8;

/**
 * `NUXT_TRUSTED_PROXY_HOPS`: how many proxies in front of the panel append to `X-Forwarded-For`. Unset or blank is 0 (nobody is trusted). Anything that is not a whole number from 0 to 8 fails
 * with the variable's name and the rule, never the value: silently falling back to 0 would hide a misconfiguration behind an API that sees only the proxy's address.
 */
export function parseTrustedProxyHops(raw: unknown): number {
  const fail = (): never => {
    throw new Error(`Invalid configuration: NUXT_TRUSTED_PROXY_HOPS must be a whole number from 0 to ${MAX_TRUSTED_PROXY_HOPS}`);
  };
  if (raw === undefined || raw === null) return 0;
  let value: number;
  if (typeof raw === 'number') value = raw;
  else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return 0;
    if (!/^-?\d+$/.test(text)) return fail();
    value = Number(text);
  } else return fail();
  return Number.isInteger(value) && value >= 0 && value <= MAX_TRUSTED_PROXY_HOPS ? value : fail();
}

/**
 * `NUXT_PANEL_ORIGIN`: the public origin of the panel (behind a reverse proxy it must be set). Blank means "ask the request". A value that is not an absolute http(s) URL without credentials
 * fails with the variable's name and what is expected; the value itself is not repeated. Only the origin of a URL is kept (a path or a query is ignored).
 */
export function parsePanelOrigin(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const message = 'Invalid configuration: NUXT_PANEL_ORIGIN must be an absolute http(s) URL without credentials, for example https://desk.example.com';
  if (typeof raw !== 'string') throw new Error(message);
  const text = raw.trim();
  if (text === '') return undefined;
  if (!URL.canParse(text)) throw new Error(message);
  const url = new URL(text);
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '') throw new Error(message);
  return url.origin;
}

const PUBLIC_URL_RULE =
  'Invalid configuration: PUBLIC_URL must be an https URL without a path, query or credentials (http only on localhost or 127.0.0.1), for example https://desk.example.com';
const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/**
 * `PUBLIC_URL` (ADR-0052): the one public address of a self-hosted installation, the same variable the API reads; the panel is served on it and `/v1` is routed to the
 * API. Blank or unset: not configured. An origin only, https, or plain http on this machine (`kubectl port-forward`, local development). A bad value fails naming the
 * variable and the rule, never the value.
 */
export function parsePublicUrl(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new Error(PUBLIC_URL_RULE);
  const text = raw.trim();
  if (text === '') return undefined;
  if (!URL.canParse(text)) throw new Error(PUBLIC_URL_RULE);
  const url = new URL(text);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  const bare = url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '' && url.password === '' && !text.includes('?') && !text.includes('#');
  if (!secure || !bare) throw new Error(PUBLIC_URL_RULE);
  return url.origin;
}

/**
 * What names the panel's public address: the runtime configuration's two settings and, ADR-0052, `PUBLIC_URL`. Not a `runtimeConfig` key (that would be `NUXT_PUBLIC_URL`):
 * the operator sets one `PUBLIC_URL` for the API and the panel alike, so it is read from the process environment unless the caller gives it (tests do).
 */
export interface PanelAddressConfig {
  readonly panelBaseUrl?: unknown;
  readonly panelOrigin: unknown;
  readonly publicUrl?: unknown;
}

/** `PUBLIC_URL` of `config`, or of the process environment when `config` does not carry the key. */
export const publicUrlOf = (config: PanelAddressConfig): unknown => ('publicUrl' in config ? config.publicUrl : process.env['PUBLIC_URL']);

/** The configured public origin of a single panel (ADR-0052 precedence): `NUXT_PANEL_ORIGIN` when set, else `PUBLIC_URL`; `undefined` lets the request decide. */
export function configuredPanelOrigin(config: PanelAddressConfig): string | undefined {
  return parsePanelOrigin(config.panelOrigin) ?? parsePublicUrl(publicUrlOf(config));
}

let providers: { readonly raw: unknown; readonly parsed: readonly AgentProvider[] } | undefined;

/** The login providers, parsed once per configured value (the runtime configuration does not change while the process runs). A failure is not remembered. */
export function cachedProviders(raw: unknown): readonly AgentProvider[] {
  if (providers !== undefined && providers.raw === raw) return providers.parsed;
  const parsed = parseAgentProviders(raw);
  providers = { raw, parsed };
  return parsed;
}
