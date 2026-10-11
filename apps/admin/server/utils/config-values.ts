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

/**
 * `NUXT_TASUKE_API_PUBLIC_URL`: the address of the API as an identity provider reaches it from outside (it may differ from `NUXT_TASUKE_API_URL`, the panel's way in). The panel
 * shows it only to name the public key set a provider reads for `private_key_jwt` (docs/09). Blank means unknown: the panel then shows the path alone and never guesses with the
 * internal address. A path prefix is kept (an API behind `/tasuke`); a query, a fragment or credentials fail with the variable's name, never the value.
 */
export function parsePublicApiUrl(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const message = 'Invalid configuration: NUXT_TASUKE_API_PUBLIC_URL must be an absolute http(s) URL without credentials, query or fragment';
  if (typeof raw !== 'string') throw new Error(message);
  const text = raw.trim();
  if (text === '') return undefined;
  if (!URL.canParse(text)) throw new Error(message);
  const url = new URL(text);
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || /[?#]/.test(text)) throw new Error(message);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

let providers: { readonly raw: unknown; readonly parsed: readonly AgentProvider[] } | undefined;

/** The login providers, parsed once per configured value (the runtime configuration does not change while the process runs). A failure is not remembered. */
export function cachedProviders(raw: unknown): readonly AgentProvider[] {
  if (providers !== undefined && providers.raw === raw) return providers.parsed;
  const parsed = parseAgentProviders(raw);
  providers = { raw, parsed };
  return parsed;
}
