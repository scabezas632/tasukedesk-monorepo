import { isIP } from 'node:net';
import { InvalidEnvironmentError } from './env.js';

const VARIABLE = 'TRUSTED_PROXIES';

/** The ranges Express knows by name (`trust proxy`): loopback, link-local and unique-local (private) addresses. */
const KEYWORDS: ReadonlySet<string> = new Set(['loopback', 'linklocal', 'uniquelocal']);

const PREFIX = /^\d{1,3}$/;

/** A range wider than these would trust far more than a proxy tier: it is refused (docs/07). */
const MIN_IPV4_PREFIX = 8;
const MIN_IPV6_PREFIX = 16;
/** `::ffff:0:0/96`: the IPv4-mapped IPv6 space. proxy-addr reads a range inside it as the IPv4 range with the prefix minus 96. */
const MAPPED_PREFIX = 96;

/** The eight 16-bit groups of an IPv6 address (zone id dropped, embedded dotted IPv4 tail expanded). Only called with an address `isIP` accepted as IPv6. */
function ipv6Groups(address: string): number[] {
  let text = address.split('%')[0] ?? address;
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted !== null) {
    const [, head, a, b, c, d] = dotted;
    text = `${head}${((Number(a) << 8) | Number(b)).toString(16)}:${((Number(c) << 8) | Number(d)).toString(16)}`;
  }
  const [left = '', right] = text.split('::');
  const leftGroups = left === '' ? [] : left.split(':');
  const rightGroups = right === undefined || right === '' ? [] : right.split(':');
  const missing = right === undefined ? 0 : 8 - leftGroups.length - rightGroups.length;
  return [...leftGroups, ...Array<string>(missing).fill('0'), ...rightGroups].map((group) => parseInt(group, 16));
}

const MAPPED_BASE: readonly number[] = [0, 0, 0, 0, 0, 0xffff, 0, 0];

function isIpv4Mapped(groups: readonly number[]): boolean {
  return groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
}

/** Whether the first `prefix` bits of the address are those of `::ffff:0:0`, that is, whether a range of that prefix and base contains the whole IPv4-mapped block. Only for prefix <= 96. */
function containsMappedBlock(groups: readonly number[], prefix: number): boolean {
  for (let bit = 0; bit < prefix; bit += 1) {
    const group = Math.floor(bit / 16);
    const mask = 0x8000 >> bit % 16;
    if (((groups[group] ?? 0) & mask) !== ((MAPPED_BASE[group] ?? 0) & mask)) return false;
  }
  return true;
}

/**
 * Whether a CIDR range of `family` with `prefix` is narrow enough. IPv4: /8 or longer. IPv6: /16 or longer, and judged by the IPv4 addresses it covers once mapped, because proxy-addr
 * matches an IPv4 peer against an IPv6 range in its mapped form (`::ffff:a.b.c.d`): a range inside the mapped block counts as the IPv4 range `/(prefix - 96)` (refused below /8); a
 * range that CONTAINS the whole block (up to /96, its first bits those of `::ffff:0:0`, for example `::/80`, `::/16` or `::ffff:0:0/95`) covers every IPv4 address, an effective /0.
 */
function isNarrowEnough(address: string, family: 4 | 6, prefix: number): boolean {
  if (family === 4) return prefix >= MIN_IPV4_PREFIX && prefix <= 32;
  if (prefix > 128) return false;
  const groups = ipv6Groups(address);
  if (prefix <= MAPPED_PREFIX && containsMappedBlock(groups, prefix)) return false;
  if (isIpv4Mapped(groups)) return prefix - MAPPED_PREFIX >= MIN_IPV4_PREFIX;
  return prefix >= MIN_IPV6_PREFIX;
}

function isTrustedProxyEntry(entry: string): boolean {
  if (KEYWORDS.has(entry)) return true;
  const slash = entry.indexOf('/');
  if (slash === -1) return isIP(entry) !== 0;
  const address = entry.slice(0, slash);
  const family = isIP(address);
  const prefix = entry.slice(slash + 1);
  return (family === 4 || family === 6) && PREFIX.test(prefix) && isNarrowEnough(address, family, Number(prefix));
}

/**
 * `TRUSTED_PROXIES`: the hops allowed to say who the end user is through `X-Forwarded-For` (the panel BFF, a load balancer). A comma-separated list of IPv4/IPv6 addresses,
 * CIDR ranges (`10.0.0.0/8`) or the Express keywords `loopback`, `linklocal`, `uniquelocal`. Unset or blank trusts nobody: the address is the socket's, as before the variable
 * existed. A malformed entry, or a range wider than the minimum prefix (IPv4 `/8`, IPv6 `/16`; an IPv4-mapped IPv6 range counts as the IPv4 range it maps to), fails the boot and the error names the variable and the position of the first refused entry ("entry 2"), never its value. The result is what Express takes as `trust proxy`.
 */
export function parseTrustedProxiesEnv(env: NodeJS.ProcessEnv): readonly string[] {
  const entries = (env[VARIABLE] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const refused = entries.findIndex((entry) => !isTrustedProxyEntry(entry));
  if (refused !== -1) throw new InvalidEnvironmentError([VARIABLE], `entry ${refused + 1}`); // the position among the written entries, never the value
  return entries;
}
