/** ADR-0044: an origin is at most this long. */
const MAX_ORIGIN_LENGTH = 300;
/** Plain http is for local development only (ADR-0044): the loopback names and addresses. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * THE rule of what a browser origin is (ADR-0044), shared by the products context (what a product configures, and the preflight) and the CORS of the customer
 * routes (the request that follows), so the two can never disagree. One origin in the only form it is kept (`scheme://host[:port]`, lower case, no default port), or `undefined` when it is not an exact origin the ADR allows: no path,
 * query, fragment, credentials or wildcard; https, or http on loopback.
 */
export function normalizeOrigin(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_ORIGIN_LENGTH || raw.includes('*')) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.hostname === '') return undefined;
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) return undefined;
  // What was typed must be the origin itself (a path, even a trailing slash, is not), written with or without its default port.
  const typed = raw.toLowerCase();
  const origin = url.origin.toLowerCase();
  const defaultPort = url.protocol === 'https:' ? ':443' : ':80';
  return typed === origin || typed === `${origin}${defaultPort}` ? origin : undefined;
}
