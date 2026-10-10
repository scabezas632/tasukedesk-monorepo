import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { BlockList, isIP } from 'node:net';

/**
 * Where Tasuke's servers must never connect on behalf of a product (SSRF, ADR-0023): loopback, private and shared ranges,
 * link-local (the cloud metadata address lives there), multicast, reserved and documentation ranges, and the IPv6 forms that
 * tunnel to an IPv4 address. Ranges are IANA's special-purpose registries; everything else counts as public.
 */
const NOT_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NOT_PUBLIC.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 96], // unspecified, loopback and the deprecated IPv4-compatible range
  ['64:ff9b::', 96], // NAT64: a gateway to an IPv4 address that could be anywhere
  ['100::', 64], ['2001::', 32], ['2001:2::', 48], ['2001:10::', 28], ['2001:db8::', 32], // discard-only, Teredo, benchmarking, ORCHID, documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], // unique local, link-local, site-local, multicast
] as const) NOT_PUBLIC.addSubnet(network, prefix, 'ipv6');

const MAPPED_DOTTED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

/** The IPv4 address an IPv4-mapped IPv6 address carries (`::ffff:a.b.c.d`, or the same in hex), if it is one. */
function mappedIpv4(address: string): string | undefined {
  const dotted = MAPPED_DOTTED.exec(address);
  if (dotted?.[1] !== undefined) return dotted[1];
  const hex = MAPPED_HEX.exec(address);
  if (hex?.[1] === undefined || hex[2] === undefined) return undefined;
  const [high, low] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/** Whether an IP address is one a server may connect to on behalf of somebody else. A value that is not an IP address is not. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6) {
    const mapped = mappedIpv4(address);
    if (mapped !== undefined) return isPublicAddress(mapped); // judged by what it carries, not by the IPv6 spelling
    return !NOT_PUBLIC.check(address, 'ipv6');
  }
  return !NOT_PUBLIC.check(address, 'ipv4');
}

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

/**
 * Whether an IP address is this machine's (127.0.0.0/8, `::1`, or an IPv4-mapped loopback). Only the installation's own identity providers may be fetched there
 * (ADR-0046 §9: the development identity provider); never what a product or an organization configures. A value that is not an IP address is not.
 */
export function isLoopbackAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6) {
    const mapped = mappedIpv4(address);
    if (mapped !== undefined) return isLoopbackAddress(mapped);
    return LOOPBACK.check(address, 'ipv6');
  }
  return LOOPBACK.check(address, 'ipv4');
}

/** The host resolves to an address that is not public. The message carries neither the name nor the address. */
export class BlockedAddressError extends Error {
  constructor() {
    super('The address of the host is not a public one');
    this.name = 'BlockedAddressError';
  }
}

export type LookupCallback = (error: Error | null, address?: string | LookupAddress[], family?: number) => void;
export type Resolver = (hostname: string, options: LookupOptions & { all: true }, callback: (error: Error | null, addresses: LookupAddress[]) => void) => void;

/**
 * A `lookup` for a socket that only ever resolves to public addresses. It runs when the SOCKET resolves the name, so the
 * answer that is checked is the answer that is connected to: a name that is public when it is configured and private when it
 * is fetched (DNS rebinding) is caught here, which a check before the request could not do. Every address must be public:
 * the socket may pick any of them.
 */
const defaultResolver: Resolver = (hostname, options, callback) => dnsLookup(hostname, options, callback);

export function createPublicOnlyLookup(resolve: Resolver = defaultResolver, isAllowed: (address: string) => boolean = isPublicAddress) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error !== null) {
        callback(error);
        return;
      }
      const first = addresses[0];
      if (first === undefined || !addresses.every((candidate) => isAllowed(candidate.address))) {
        callback(new BlockedAddressError());
        return;
      }
      if (options.all === true) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}
