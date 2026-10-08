import { isIP } from 'node:net';
import { InvalidEnvironmentError } from './env.js';

const VARIABLE = 'TRUSTED_PROXIES';

/** The ranges Express knows by name (`trust proxy`): loopback, link-local and unique-local (private) addresses. */
const KEYWORDS: ReadonlySet<string> = new Set(['loopback', 'linklocal', 'uniquelocal']);

const PREFIX = /^\d{1,3}$/;

function isTrustedProxyEntry(entry: string): boolean {
  if (KEYWORDS.has(entry)) return true;
  const slash = entry.indexOf('/');
  if (slash === -1) return isIP(entry) !== 0;
  const family = isIP(entry.slice(0, slash));
  const prefix = entry.slice(slash + 1);
  // A /0 matches every address, so it would trust every hop and let any client forge `X-Forwarded-For`: refused.
  return family !== 0 && PREFIX.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (family === 4 ? 32 : 128);
}

/**
 * `TRUSTED_PROXIES`: the hops allowed to say who the end user is through `X-Forwarded-For` (the panel BFF, a load balancer). A comma-separated list of IPv4/IPv6 addresses,
 * CIDR ranges (`10.0.0.0/8`) or the Express keywords `loopback`, `linklocal`, `uniquelocal`. Unset or blank trusts nobody: the address is the socket's, as before the variable
 * existed. A malformed entry, or a range that matches every address (`0.0.0.0/0`, `::/0`), fails the boot and the error names the variable only. The result is what Express takes as `trust proxy`.
 */
export function parseTrustedProxiesEnv(env: NodeJS.ProcessEnv): readonly string[] {
  const entries = (env[VARIABLE] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (!entries.every(isTrustedProxyEntry)) throw new InvalidEnvironmentError([VARIABLE]);
  return entries;
}
