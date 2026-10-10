const MAX_URL = 2048;
/** Names that never resolve on the public internet. The address check at fetch time is the real defense; this is the first one. */
const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa', '.lan', '.intranet'];
const PUBLIC_TLD = /\.(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * A URL somebody other than the operator of the installation configures (a product's key set, ADR-0023; an organization's identity provider, ADR-0046 §9), in its
 * normalized form, or `undefined` when it must not be used. Tasuke's servers fetch such URLs on behalf of whoever configured them (SSRF), so what one may name is
 * narrow: https only, no credentials, no fragment, the default port, and a public DNS name: no IP address in any notation (the URL parser turns `2130706433` and
 * `0x7f000001` into `127.0.0.1`, which is caught here), no single label, no internal suffix. A name that LOOKS public but resolves to a private address is stopped
 * when the URL is fetched, which checks the resolved addresses (`createJwksFetch`).
 */
export function parsePublicHttpsUrl(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined; // the type says text; a caller that parsed nothing may hand over anything
  const typed = raw.trim();
  if (typed === '' || typed.length > MAX_URL) return undefined;
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '' || url.port !== '') return undefined;
  const host = url.hostname;
  if (host === '' || host.startsWith('[') || host.endsWith('.') || !host.includes('.')) return undefined;
  if (host === 'localhost' || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return undefined;
  if (!PUBLIC_TLD.test(host)) return undefined; // an address (digits) or a name whose last label is not a top level domain
  return url.href;
}

/** The key set URL of a product or of an organization's identity provider: the strict rule above (see the fetch's own suite, `guarded-jwks-fetch.spec.ts`). */
export const parseJwksUri = parsePublicHttpsUrl;
