import { isIP } from 'node:net';

/** The bucket of a request that carries no usable address (a socket that is already gone): they share one, so none is ever free. */
export const UNKNOWN_CLIENT = 'unknown';

const IPV4_TAIL = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV4_MAPPED = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;

/** The eight 16-bit groups of an IPv6 address (`::` expanded, a dotted IPv4 tail read as two groups). The address is already known to be a valid IPv6 one. */
function groupsOf(address: string): number[] {
  const tail = IPV4_TAIL.exec(address);
  const text =
    tail === null
      ? address
      : `${address.slice(0, tail.index)}${((Number(tail[1]) << 8) | Number(tail[2])).toString(16)}:${((Number(tail[3]) << 8) | Number(tail[4])).toString(16)}`;
  const [head = '', rest = ''] = text.split('::');
  const before = head === '' ? [] : head.split(':');
  const after = rest === '' ? [] : rest.split(':');
  const zeros = text.includes('::') ? Array.from({ length: 8 - before.length - after.length }, () => '0') : [];
  return [...before, ...zeros, ...after].map((group) => Number.parseInt(group, 16));
}

/**
 * The key of the coarse address limit of the token exchange. An IPv4 address is its own key; an IPv4-mapped IPv6 address is the IPv4 address it carries (a dual-stack socket must
 * not split one client in two); any other IPv6 address is its /64 (the first four groups): one subscriber gets a whole /64, so counting each host would hand an attacker 2^64
 * buckets. Whatever is not an address shares one bucket. The key is never logged or repeated: an address is personal data.
 */
export function addressGroupOf(address: string | undefined): string {
  const bare = address?.split('%')[0] ?? ''; // a zone identifier (`fe80::1%eth0`) is local to the host
  const family = isIP(bare);
  if (family === 4) return bare;
  if (family !== 6) return UNKNOWN_CLIENT;
  const mapped = IPV4_MAPPED.exec(bare)?.[1];
  if (mapped !== undefined && isIP(mapped) === 4) return mapped;
  return `${groupsOf(bare)
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}
