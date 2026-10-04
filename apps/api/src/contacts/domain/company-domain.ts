/** Lower case ASCII labels, at least two of them, a top level domain of letters (or punycode): never an IP address nor a bare host name. */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** Anything that would make `new URL` read a path, a port, credentials, an address literal or an escape instead of a host name. */
const NOT_A_HOST = /[\s/\\?#:@[\]%]/;
const MAX_LENGTH = 253;

/**
 * The one form a company e-mail domain is stored and matched in (docs/03, contact resolution): trimmed, lower case,
 * ASCII (an internationalized name becomes punycode). `undefined` for anything that is not a plain DNS name: an e-mail
 * address, a URL, a host with a path or a port, an IP address, a single label. A leading `@` is tolerated, as an admin
 * types "@acme.example.com". Matching is on the whole domain: `mail.acme.example.com` is not `acme.example.com`.
 */
export function normalizeDomain(raw: string): string | undefined {
  const typed = raw.trim().replace(/^@/, '');
  if (typed === '' || NOT_A_HOST.test(typed)) return undefined;
  let host: string;
  try {
    host = new URL(`http://${typed}`).hostname; // the platform's IDNA mapping: case folding and punycode
  } catch {
    return undefined;
  }
  return host.length <= MAX_LENGTH && DOMAIN.test(host) ? host : undefined;
}
