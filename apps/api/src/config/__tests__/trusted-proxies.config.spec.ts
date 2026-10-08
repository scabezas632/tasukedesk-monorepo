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
