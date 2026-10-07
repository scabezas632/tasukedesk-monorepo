import { describe, expect, it } from 'vitest';
import { addressGroupOf } from '../client-address.js';

/** The address brake counts a network, not a host, when the address is IPv6: one subscriber gets a whole /64, so counting each host would give an attacker 2^64 free buckets. */
describe('addressGroupOf (the key of the coarse address limit of the token exchange)', () => {
  it('keeps an IPv4 address whole', () => {
    expect(addressGroupOf('203.0.113.7')).toBe('203.0.113.7');
  });

  it('reads an IPv4-mapped IPv6 address as the IPv4 address it carries, so a dual-stack socket does not split one client in two', () => {
    expect(addressGroupOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 addresses by their /64: the first four groups, normalised', () => {
    expect(addressGroupOf('2001:db8:abcd:12:1:2:3:4')).toBe('2001:db8:abcd:12::/64');
    expect(addressGroupOf('2001:db8:abcd:12:ffff:ffff:ffff:ffff')).toBe('2001:db8:abcd:12::/64');
    expect(addressGroupOf('2001:DB8:ABCD:0012::1')).toBe('2001:db8:abcd:12::/64');
  });

  it('expands a compressed address before cutting it', () => {
    expect(addressGroupOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressGroupOf('::1')).toBe('0:0:0:0::/64');
    expect(addressGroupOf('::')).toBe('0:0:0:0::/64');
  });

  it('ignores a zone identifier', () => {
    expect(addressGroupOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('puts what is not an address (or is missing) in one shared bucket, so nobody is ever free', () => {
    expect(addressGroupOf(undefined)).toBe('unknown');
    expect(addressGroupOf('')).toBe('unknown');
    expect(addressGroupOf('not-an-address')).toBe('unknown');
  });
});
