import type { H3Event } from 'h3';
import { clientAddressOf } from './admin-config';
import type { OAuthDiscoveryPath } from './oauth-discovery-paths';

/*
 * ADR-0103 §8: the API serves the OAuth discovery documents (`oauth-discovery-paths.ts`), but every deployment sends only `/v1` to the API and the rest to the panel
 * (the Compose Caddyfile, the chart's Ingress), so they reach the panel, which forwards them to the same path of the API and answers what it answered. Only these two
 * paths, only reads, and never a cookie or a token: they are public metadata, built by the API from its configuration.
 */

/** How long the API has to answer, the body included, before the panel says it is unreachable. */
const DISCOVERY_TIMEOUT_MS = 5000;

/** h3's `allowHead` of `assertMethod`: a HEAD is let through with the GET (and forwarded as a HEAD). */
const ALLOW_HEAD = true;

/** What of the API's answer reaches the client: the type and the cache headers of the document, and `Retry-After` of the metadata's rate limit (ADR-0103 §8). */
const PASSED_HEADERS = ['content-type', 'cache-control', 'etag', 'retry-after'] as const;

export interface OAuthDiscoveryRequest {
  /** `NUXT_TASUKE_API_URL`. */
  readonly apiUrl: string;
  readonly path: OAuthDiscoveryPath;
  readonly method: 'GET' | 'HEAD';
  /**
   * The `Host` the visitor sent to the panel, forwarded as `X-Forwarded-Host`: in hosted mode the API picks the organization's slug from it (ADR-0103 §9) and builds
   * every URL from its own configuration, never from the host; in single mode it uses `PUBLIC_URL` and ignores it. The API honors it only from its `TRUSTED_PROXIES`.
   */
  readonly host: string | undefined;
  /** The visitor's address for the metadata's per-address budget (ADR-0103 §8), as every call of the BFF sends it (`X-Forwarded-For`, docs/07). */
  readonly clientAddress: string | undefined;
  /** The visitor's `If-None-Match`, so a client revalidating its copy gets the API's `304` instead of the whole document again. A validator, never a credential. */
  readonly ifNoneMatch: string | undefined;
}

export type OAuthDiscoveryAnswer =
  | { readonly kind: 'ANSWERED'; readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: Uint8Array }
  | { readonly kind: 'UNREACHABLE' };

export interface OAuthDiscoveryDeps {
  readonly fetch: typeof globalThis.fetch;
  /** `DISCOVERY_TIMEOUT_MS` unless given (a test shortens it). */
  readonly timeoutMs?: number;
}

const DEFAULT_DEPS: OAuthDiscoveryDeps = { fetch: (input, init) => globalThis.fetch(input, init) };

/**
 * Asks the API for one discovery document as the visitor would have asked it: the same path and method, the visitor's host, address and `If-None-Match`, nothing else.
 * Any status of the API is an answer (its 304, 404, 429 or 5xx included), passed on as it is; no answer at all (no connection, a timeout, a redirect, a body that breaks)
 * is `UNREACHABLE`.
 */
export async function relayOAuthDiscovery(request: OAuthDiscoveryRequest, deps: OAuthDiscoveryDeps = DEFAULT_DEPS): Promise<OAuthDiscoveryAnswer> {
  const headers: Record<string, string> = {};
  if (request.host !== undefined) headers['x-forwarded-host'] = request.host;
  if (request.clientAddress !== undefined) headers['x-forwarded-for'] = request.clientAddress;
  if (request.ifNoneMatch !== undefined) headers['if-none-match'] = request.ifNoneMatch;
  try {
    const response = await deps.fetch(`${request.apiUrl.replace(/\/+$/, '')}${request.path}`, {
      method: request.method,
      headers,
      redirect: 'error', // the API never redirects these; following one would serve an address of its own network
      signal: AbortSignal.timeout(deps.timeoutMs ?? DISCOVERY_TIMEOUT_MS),
    });
    const body = new Uint8Array(await response.arrayBuffer());
    const passed: Record<string, string> = {};
    for (const name of PASSED_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) passed[name] = value;
    }
    return { kind: 'ANSWERED', status: response.status, headers: passed, body };
  } catch {
    return { kind: 'UNREACHABLE' };
  }
}

/**
 * The route of one discovery document (`server/handlers/`, registered in `nuxt.config.ts`): GET and HEAD only (any other method is a 405 that never reaches the API). An unreachable API is
 * the BFF's 503 `API_UNREACHABLE`, which names neither the API's address nor the cause; the log line is a constant key. A `304` of the API is passed back as it is, with no body.
 */
export async function serveOAuthDiscovery(event: H3Event, path: OAuthDiscoveryPath, deps: OAuthDiscoveryDeps = DEFAULT_DEPS): Promise<Uint8Array> {
  assertMethod(event, 'GET', ALLOW_HEAD);
  const answer = await relayOAuthDiscovery(
    {
      apiUrl: useRuntimeConfig(event).tasukeApiUrl,
      path,
      method: event.method === 'HEAD' ? 'HEAD' : 'GET',
      host: getRequestHeader(event, 'host'),
      clientAddress: clientAddressOf(event),
      ifNoneMatch: getRequestHeader(event, 'if-none-match'),
    },
    deps,
  );
  if (answer.kind === 'UNREACHABLE') {
    console.warn('oauth_discovery_unreachable');
    throw createError({ statusCode: 503, data: { code: 'API_UNREACHABLE' } });
  }
  setResponseStatus(event, answer.status);
  for (const [name, value] of Object.entries(answer.headers)) setResponseHeader(event, name, value);
  return answer.body;
}
