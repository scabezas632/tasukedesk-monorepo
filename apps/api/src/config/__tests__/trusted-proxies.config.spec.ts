import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../env.js';
import { parseTrustedProxiesEnv } from '../trusted-proxies.config.js';

/** `TRUSTED_PROXIES` (docs/07): which hops may tell the API who the end user is. Unset means nobody, which is how the API behaved before the variable existed. */
describe('parseTrustedProxiesEnv (docs/07)', () => {
  it.each([[{}], [{ TRUSTED_PROXIES: '' }], [{ TRUSTED_PROXIES: '   ' }], [{ TRUSTED_PROXIES: ' , ,' }]])('trusts no proxy when the variable is unset or blank: %j', (env) => {
    expect(parseTrustedProxiesEnv(env)).toEqual([]);
  });

  it('reads addresses, CIDR ranges and the Express keywords, trimming each entry', () => {
    expect(parseTrustedProxiesEnv({ TRUSTED_PROXIES: ' 10.0.0.1 , 192.168.0.0/16,::1, 2001:db8::/32 ,loopback,linklocal,uniquelocal' })).toEqual([
      '10.0.0.1',
      '192.168.0.0/16',
      '::1',
      '2001:db8::/32',
      'loopback',
      'linklocal',
      'uniquelocal',
    ]);
  });

  it('accepts the narrowest prefix of each family and a broad one that is not a catch-all', () => {
    expect(parseTrustedProxiesEnv({ TRUSTED_PROXIES: '10.0.0.1/32,::1/128,10.0.0.0/8,2001:db8::/32' })).toEqual(['10.0.0.1/32', '::1/128', '10.0.0.0/8', '2001:db8::/32']);
  });

  // F24 near misses: ranges that do not contain the whole mapped block, or are inside it as an IPv4 range of /8 or longer, stay valid.
  it.each([
    ['an IPv6 range that stops just before the mapped block\'s first set bit (::/81)', '::/81'],
    ['an IPv6 range of the IPv4-compatible block, not the mapped one (::/96)', '::/96'],
    ['a range whose first 80 bits are not all zero', '1::/80'],
    ['a range next to the mapped block (::fffe:0:0/96)', '::fffe:0:0/96'],
    ['a range with a one bit where the mapped block has a zero', '0:0:0:0:8000::/81'],
    ['a global range (2001:db8::/32)', '2001:db8::/32'],
    ['a mapped range of /8 (::ffff:10.0.0.0/104)', '::ffff:10.0.0.0/104'],
    ['a mapped range inside it, written in hexadecimal (0:0:0:0:0:ffff:a00:0/104)', '0:0:0:0:0:ffff:a00:0/104'],
  ])('accepts %s', (_label, value) => {
    expect(parseTrustedProxiesEnv({ TRUSTED_PROXIES: value })).toEqual([value]);
  });

  it('accepts the shortest prefix of each family (IPv4 /8, IPv6 /16), also for an IPv4-mapped range judged as the IPv4 prefix', () => {
    expect(parseTrustedProxiesEnv({ TRUSTED_PROXIES: '10.0.0.0/8,2001::/16,::ffff:10.0.0.0/104,::ffff:a00:0/104,::ffff:10.1.2.3/128,::ffff:10.1.2.3' })).toEqual([
      '10.0.0.0/8',
      '2001::/16',
      '::ffff:10.0.0.0/104',
      '::ffff:a00:0/104',
      '::ffff:10.1.2.3/128',
      '::ffff:10.1.2.3',
    ]);
  });

  it.each([
    ['a host name', 'proxy.internal'],
    ['a malformed IPv4 address', '10.0.0.256'],
    ['a truncated IPv4 address', '10.0.0'],
    ['a malformed IPv6 address', '2001:::1'],
    ['a CIDR with a malformed address', '10.0.0.999/8'],
    ['a CIDR with a prefix too long for IPv4', '10.0.0.0/33'],
    ['a CIDR with a prefix too long for IPv6', '2001:db8::/129'],
    ['a CIDR with a negative prefix', '10.0.0.0/-1'],
    ['a CIDR with a non numeric prefix', '10.0.0.0/eight'],
    ['a CIDR with an empty prefix', '10.0.0.0/'],
    ['a CIDR with a netmask instead of a prefix', '10.0.0.0/255.0.0.0'],
    ['an unknown keyword', 'private'],
    ['a keyword in another case', 'Loopback'],
    ['a valid entry next to an invalid one', 'loopback,10.0.0.256'],
    // A /0 trusts every hop: any client could then forge X-Forwarded-For and take a fresh budget of the exchange brake each time (docs/07).
    ['the IPv4 catch-all range', '0.0.0.0/0'],
    ['the IPv6 catch-all range', '::/0'],
    ['a catch-all range with a zero-padded prefix', '10.0.0.0/00'],
    ['a catch-all range of another base address', '192.168.1.1/0'],
    ['a catch-all range next to a valid entry', 'loopback,::/0'],
    // proxy-addr turns an IPv4-mapped IPv6 range into the IPv4 one, so ::ffff:0.0.0.0/96 is 0.0.0.0/0 in disguise.
    ['the IPv4 catch-all written as an IPv4-mapped IPv6 range', '::ffff:0.0.0.0/96'],
    ['the IPv4-mapped catch-all in hexadecimal form', '::ffff:0:0/96'],
    ['an IPv4-mapped range narrower than an IPv4 /8', '::ffff:10.0.0.0/103'],
    ['an IPv4-mapped range shorter than the mapping prefix', '::ffff:0:0/80'],
    // Two halves of the address space are as good as /0: no IPv4 range wider than /8 is accepted.
    ['half of the IPv4 space', '0.0.0.0/1'],
    ['the other half of the IPv4 space', '128.0.0.0/1'],
    ['an IPv4 /7 range', '10.0.0.0/7'],
    ['an IPv6 /15 range', '2000::/15'],
    ['half of the IPv6 space', '8000::/1'],
    // F24: an IPv6 range that CONTAINS the IPv4-mapped block without being written as one. proxy-addr matches an IPv4 peer against an IPv6 subnet in its mapped form, so these trust every IPv4 hop.
    ['an all-zero IPv6 range that contains the mapped block (::/80)', '::/80'],
    ['the shortest of them (::/16)', '::/16'],
    ['one in the middle (::/48)', '::/48'],
    ['a range with a non-zero host part that still contains the mapped block', '::1/80'],
    ['a zero range written out in full', '0:0:0:0:0:0:0:0/64'],
    ['a range that starts at the mapped block and is wider than it (::ffff:0:0/95)', '::ffff:0:0/95'],
    ['a range that starts at the mapped block and is wider than it, with a host part (::ffff:1.2.3.4/90)', '::ffff:1.2.3.4/90'],
    ['the mapped block as an IPv4 /0 at its other spelling', '0:0:0:0:0:ffff:0:0/96'],
  ])('fails the boot, naming only the variable, for %s', (_label, value) => {
    let thrown: unknown;
    try {
      parseTrustedProxiesEnv({ TRUSTED_PROXIES: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidEnvironmentError);
    expect((thrown as InvalidEnvironmentError).variables).toEqual(['TRUSTED_PROXIES']);
    expect((thrown as Error).message).not.toContain(value);
  });
});

// F27: a stricter rule turns values that used to boot (fc00::/7) into boot failures. The error says which entry, by position, and never what it holds.
describe('the boot error of TRUSTED_PROXIES names the entry by position', () => {
  const failureOf = (value: string): InvalidEnvironmentError => {
    try {
      parseTrustedProxiesEnv({ TRUSTED_PROXIES: value });
    } catch (error) {
      if (error instanceof InvalidEnvironmentError) return error;
      throw error;
    }
    throw new Error('expected a failure');
  };

  it.each([
    ['the first entry', 'fc00::/7,loopback', 'entry 1'],
    ['the second entry', 'loopback,0.0.0.0/0', 'entry 2'],
    ['the third, counting the entries that are written, not the blanks between them', 'loopback, ,10.0.0.1,::/16,uniquelocal', 'entry 3'],
  ])('says %s', (_label, value, where) => {
    const error = failureOf(value);
    expect(error.variables).toEqual(['TRUSTED_PROXIES']);
    expect(error.message).toBe(`Invalid environment configuration: TRUSTED_PROXIES (${where})`);
  });

  it('never repeats the value of the entry', () => {
    expect(failureOf('loopback,203.0.113.0/1').message).not.toMatch(/203|\/1\b/);
  });

  it('names the first entry that is refused when several are', () => {
    expect(failureOf('10.0.0.0/7,0.0.0.0/0').message).toContain('entry 1');
  });
});
