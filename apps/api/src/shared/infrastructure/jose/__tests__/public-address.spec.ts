import { describe, expect, it } from 'vitest';
import { BlockedAddressError, createPublicOnlyLookup, isLoopbackAddress, isPublicAddress } from '../public-address.js';
import type { LookupCallback } from '../public-address.js';

describe('isPublicAddress (what Tasuke\'s servers may connect to on behalf of a product, ADR-0023)', () => {
  it.each([
    '8.8.8.8', '1.1.1.1', '93.184.216.34', '151.101.1.69', '203.0.114.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1',
    '2001:4860:4860::8888', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e',
    '::ffff:8.8.8.8', // an IPv4-mapped address is judged by the IPv4 address it carries
  ])('accepts the public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ['this network', '0.0.0.0'], ['this network, other', '0.1.2.3'],
    ['private 10/8', '10.0.0.5'], ['private 172.16/12', '172.16.0.1'], ['private 172.31', '172.31.255.254'], ['private 192.168/16', '192.168.1.1'],
    ['loopback', '127.0.0.1'], ['loopback, other', '127.255.255.254'],
    ['link-local and cloud metadata', '169.254.169.254'],
    ['carrier-grade NAT', '100.64.0.1'], ['carrier-grade NAT, end', '100.127.255.255'],
    ['IETF protocol assignments', '192.0.0.8'], ['documentation TEST-NET-1', '192.0.2.1'], ['documentation TEST-NET-2', '198.51.100.1'], ['documentation TEST-NET-3', '203.0.113.7'],
    ['benchmarking', '198.18.0.1'], ['multicast', '224.0.0.1'], ['reserved', '240.0.0.1'], ['broadcast', '255.255.255.255'],
    ['IPv6 unspecified', '::'], ['IPv6 loopback', '::1'], ['IPv6 link-local', 'fe80::1'], ['IPv6 unique local', 'fd12:3456::1'], ['IPv6 unique local fc00', 'fc00::1'],
    ['IPv6 multicast', 'ff02::1'], ['IPv6 documentation', '2001:db8::1'], ['IPv6 discard-only', '100::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'], ['IPv4-mapped private', '::ffff:10.0.0.1'], ['IPv4-mapped metadata', '::ffff:169.254.169.254'], ['IPv4-mapped, written in hex', '::ffff:7f00:1'],
    ['NAT64 (a gateway to IPv4 that could point anywhere)', '64:ff9b::7f00:1'], ['6to4', '2002:7f00:1::1'], ['Teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['not an address', 'localhost'], ['an empty string', ''], ['a host name', 'example.com'],
  ])('refuses %s: %s', (_, address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('createPublicOnlyLookup (the check made when the socket resolves the name, so a name that changes its answer is caught)', () => {
  const resolving = (...addresses: string[]) => (_host: string, _options: unknown, callback: (error: Error | null, addresses: Array<{ address: string; family: number }>) => void): void =>
    callback(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  const run = (lookup: ReturnType<typeof createPublicOnlyLookup>, options: { all?: boolean } = {}) =>
    new Promise<{ error: Error | null; result: unknown }>((resolve) => {
      (lookup as unknown as (host: string, options: unknown, callback: LookupCallback) => void)('acme.example.com', options, (error, ...rest) => resolve({ error, result: rest }));
    });

  it('hands back the addresses when every one of them is public, in both shapes the socket may ask for', async () => {
    const lookup = createPublicOnlyLookup(resolving('93.184.216.34', '2606:4700::1111'));
    expect((await run(lookup, { all: true })).result).toEqual([[{ address: '93.184.216.34', family: 4 }, { address: '2606:4700::1111', family: 6 }]]);
    expect((await run(lookup)).result).toEqual(['93.184.216.34', 4]);
  });

  it.each([
    ['the only address is private', ['10.0.0.5']],
    ['one of several addresses is private (the socket could pick it)', ['93.184.216.34', '169.254.169.254']],
    ['the name points at loopback', ['127.0.0.1']],
    ['the name points at an IPv4-mapped private address', ['::ffff:192.168.0.1']],
  ])('refuses when %s', async (_, addresses) => {
    const { error } = await run(createPublicOnlyLookup(resolving(...addresses)), { all: true });
    expect(error).toBeInstanceOf(BlockedAddressError);
  });

  it('never echoes the name or the address in the error', async () => {
    const { error } = await run(createPublicOnlyLookup(resolving('10.9.8.7')));
    expect(error?.message).toBe('The address of the host is not a public one');
    expect(error?.message).not.toMatch(/10\.9\.8\.7|acme/);
  });

  it('passes a resolution error through unchanged', async () => {
    const failing = (_host: string, _options: unknown, callback: (error: Error | null, addresses: []) => void): void => callback(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), []);
    const { error } = await run(createPublicOnlyLookup(failing));
    expect(error).toMatchObject({ code: 'ENOTFOUND' });
  });
});

describe('isLoopbackAddress (where only the installation\'s own identity providers may be fetched, ADR-0046 §9)', () => {
  it.each(['127.0.0.1', '127.255.255.254', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1'])('takes %s as this machine', (address) => {
    expect(isLoopbackAddress(address)).toBe(true);
  });

  it.each(['10.0.0.1', '192.168.1.1', '169.254.169.254', '8.8.8.8', '::', 'fe80::1', '::ffff:10.0.0.1', 'localhost', ''])('does not take %s', (address) => {
    expect(isLoopbackAddress(address)).toBe(false);
  });
});
