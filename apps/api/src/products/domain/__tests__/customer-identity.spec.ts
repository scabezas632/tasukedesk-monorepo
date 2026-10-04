import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { CUSTOMER_TOKEN_ALGORITHMS, parseCustomerIdentity, RESERVED_CUSTOMER_ISSUER } from '../customer-identity.js';
import { InvalidCustomerIdentityError } from '../product.errors.js';

const valid = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/.well-known/jwks.json' };

describe('parseCustomerIdentity (ADR-0023: how a product proves who its customers are)', () => {
  it('accepts an issuer and an https key set URL, trimmed and in their normalized form, with every asymmetric algorithm by default', () => {
    const identity = expectOk(parseCustomerIdentity({ issuer: `  ${valid.issuer}  `, jwksUri: '  HTTPS://Auth.ACME.example.com/.well-known/jwks.json  ' }));
    expect(identity).toEqual({ issuer: valid.issuer, jwksUri: valid.jwksUri, algorithms: ['RS256', 'ES256', 'EdDSA'] });
  });

  it('keeps the algorithms the product chose, once each', () => {
    expect(expectOk(parseCustomerIdentity({ ...valid, algorithms: ['ES256', 'ES256', 'EdDSA'] })).algorithms).toEqual(['ES256', 'EdDSA']);
  });

  it('keeps the allowed algorithms asymmetric and frozen: nothing widens them at runtime', () => {
    expect([...CUSTOMER_TOKEN_ALGORITHMS]).toEqual(['RS256', 'ES256', 'EdDSA']);
    expect(Object.isFrozen(CUSTOMER_TOKEN_ALGORITHMS)).toBe(true);
  });

  it.each([
    ['an empty issuer', { issuer: '' }, 'issuer'],
    ['a blank issuer', { issuer: '   ' }, 'issuer'],
    ['an issuer over 255 characters', { issuer: 'x'.repeat(256) }, 'issuer'],
    ['an issuer with a space', { issuer: 'acme auth' }, 'issuer'],
    ['an issuer with a line break', { issuer: 'acme\nauth' }, 'issuer'],
    // The use case hands over what the HTTP layer parsed, but the domain is also reached from adapters that parse nothing:
    // a value of another type is a rejection, never a TypeError out of `.trim()` (a 500 for what is a bad request).
    ['an issuer that is not text', { issuer: 42 }, 'issuer'],
    ['a missing issuer', { issuer: undefined }, 'issuer'],
    ['a key set URL that is not text', { jwksUri: 42 }, 'jwksUri'],
    ['a missing key set URL', { jwksUri: null }, 'jwksUri'],
    ['the issuer of Tasuke\'s own tokens (agents and customers must never be interchangeable, golden rule 10)', { issuer: RESERVED_CUSTOMER_ISSUER }, 'issuer'],
    ['no algorithm at all', { algorithms: [] }, 'algorithms'],
    ['HMAC', { algorithms: ['HS256'] }, 'algorithms'],
    ['alg none', { algorithms: ['none'] }, 'algorithms'],
    ['an algorithm among valid ones that is not allowed', { algorithms: ['ES256', 'HS512'] }, 'algorithms'],
    ['algorithms that are not a list', { algorithms: 'ES256' }, 'algorithms'],
    ['an algorithm that is not text', { algorithms: [256] }, 'algorithms'],
  ])('rejects %s', (_, override, field) => {
    expect(expectErr(parseCustomerIdentity({ ...valid, ...override } as never), InvalidCustomerIdentityError).field).toBe(field);
  });

  // SSRF (ADR-0023): the URL is fetched by Tasuke's servers on behalf of whoever configures it, so what can be reached is
  // limited when it is configured, and again when it is fetched (the resolved address, see the key set fetcher).
  describe('the key set URL', () => {
    it.each([
      ['http instead of https', 'http://auth.acme.example.com/jwks.json'],
      ['a file URL', 'file:///etc/passwd'],
      ['a data URL', 'data:application/json,{"keys":[]}'],
      ['credentials in the URL', 'https://user:secret@auth.acme.example.com/jwks.json'],
      ['a user name without a password', 'https://user@auth.acme.example.com/jwks.json'],
      ['a fragment', 'https://auth.acme.example.com/jwks.json#frag'],
      ['a port other than 443', 'https://auth.acme.example.com:8443/jwks.json'],
      ['localhost', 'https://localhost/jwks.json'],
      ['a name under localhost', 'https://anything.localhost/jwks.json'],
      ['an IPv4 address', 'https://203.0.113.7/jwks.json'],
      ['the loopback address', 'https://127.0.0.1/jwks.json'],
      ['the cloud metadata address', 'https://169.254.169.254/latest/meta-data/'],
      ['a private address', 'https://10.0.0.5/jwks.json'],
      ['an IPv4 address written in decimal (what the URL parser turns into 127.0.0.1)', 'https://2130706433/jwks.json'],
      ['an IPv4 address written in hexadecimal', 'https://0x7f000001/jwks.json'],
      ['an IPv6 address', 'https://[::1]/jwks.json'],
      ['an IPv4-mapped IPv6 address', 'https://[::ffff:127.0.0.1]/jwks.json'],
      ['a single label host', 'https://intranet/jwks.json'],
      ['an internal name', 'https://metadata.internal/jwks.json'],
      ['a .local name', 'https://printer.local/jwks.json'],
      ['a trailing dot host', 'https://auth.acme.example.com./jwks.json'],
      ['a relative URL', '/jwks.json'],
      ['text that is not a URL', 'not a url'],
      ['an empty string', ''],
      ['a URL over 2048 characters', `https://auth.acme.example.com/${'a'.repeat(2048)}`],
    ])('rejects %s', (_, jwksUri) => {
      expect(expectErr(parseCustomerIdentity({ ...valid, jwksUri }), InvalidCustomerIdentityError).field).toBe('jwksUri');
    });

    it('accepts an explicit 443, a query and a path, and stores the normalized URL', () => {
      expect(expectOk(parseCustomerIdentity({ ...valid, jwksUri: 'https://auth.acme.example.com:443/keys?tenant=acme' })).jwksUri).toBe('https://auth.acme.example.com/keys?tenant=acme');
    });

    it('never echoes the rejected value in the error', () => {
      const error = expectErr(parseCustomerIdentity({ ...valid, jwksUri: 'https://user:hunter2@10.0.0.5/' }), InvalidCustomerIdentityError);
      expect(error.message).toBe('Invalid customer identity: jwksUri');
    });
  });
});
