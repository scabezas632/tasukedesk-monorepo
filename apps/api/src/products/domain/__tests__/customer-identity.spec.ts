import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { CUSTOMER_TOKEN_ALGORITHMS, parseCustomerIdentity } from '../customer-identity.js';
import { InvalidCustomerIdentityError } from '../product.errors.js';

const valid = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/.well-known/jwks.json' };

describe('parseCustomerIdentity (ADR-0023: how a product proves who its customers are)', () => {
  it('accepts an issuer and an https key set URL, trimmed and in their normalized form, with every asymmetric algorithm by default', () => {
    const identity = expectOk(parseCustomerIdentity({ issuer: `  ${valid.issuer}  `, jwksUri: '  HTTPS://Auth.ACME.example.com/.well-known/jwks.json  ' }));
    expect(identity).toEqual({ issuer: valid.issuer, jwksUri: valid.jwksUri, publicKeys: [], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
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
    ['no key source: neither a key set URL nor public keys', { jwksUri: null }, 'keySource'],
    ['the issuer of Tasuke\'s own tokens (agents and customers must never be interchangeable, golden rule 10)', { issuer: 'tasuke' }, 'issuer'],
    ['the issuer of what a portal of the academy gives its own page (ADR-0176 §5)', { issuer: 'tasuke-portal' }, 'issuer'],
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

// ADR-0023 "clave pública configurada" (built by ADR-0044): one or more public keys, for rotation, INSTEAD of a key set URL. Only public members are kept, each
// key must be usable with an algorithm the product allows, and nothing private is ever accepted (a private key pasted by mistake is refused, never stored).
describe('the configured public keys (ADR-0023, ADR-0044)', () => {
  const B64 = (bytes: number): string => Buffer.alloc(bytes, 7).toString('base64url');
  const ed25519 = { kid: 'ed-2026-10', kty: 'OKP', crv: 'Ed25519', x: B64(32) };
  const p256 = { kid: 'ec-1', kty: 'EC', crv: 'P-256', x: B64(32), y: B64(32) };
  const rsa = { kid: 'rsa-1', kty: 'RSA', n: B64(256), e: 'AQAB' };
  const keyed = (publicKeys: unknown[], extra: Record<string, unknown> = {}) => parseCustomerIdentity({ issuer: valid.issuer, publicKeys, ...extra });

  it('accepts one key of each kind, keeping only its public members, and no key set URL', () => {
    const identity = expectOk(keyed([{ ...ed25519, alg: 'EdDSA', use: 'sig' }, p256, rsa]));
    expect(identity).toEqual({ issuer: valid.issuer, jwksUri: null, publicKeys: [ed25519, p256, rsa], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
  });

  it('keeps several keys of one kind for a rotation, told apart by kid', () => {
    expect(expectOk(keyed([ed25519, { ...ed25519, kid: 'ed-2026-11' }])).publicKeys.map((key) => key.kid)).toEqual(['ed-2026-10', 'ed-2026-11']);
  });

  it.each([
    ['both a key set URL and public keys', [ed25519], { jwksUri: valid.jwksUri }, 'keySource'],
    ['an empty list of keys and no URL', [], {}, 'keySource'],
    ['more than five keys', Array.from({ length: 6 }, (_, i) => ({ ...ed25519, kid: `k${i}` })), {}, 'publicKeys'],
    ['two keys with the same kid', [ed25519, { ...p256, kid: ed25519.kid }], {}, 'publicKeys'],
    ['a key without a kid', [{ ...ed25519, kid: undefined }], {}, 'publicKeys'],
    ['a kid with a space', [{ ...ed25519, kid: 'my key' }], {}, 'publicKeys'],
    ['a kid over 64 characters', [{ ...ed25519, kid: 'k'.repeat(65) }], {}, 'publicKeys'],
    ['a private Ed25519 key (it has d)', [{ ...ed25519, d: B64(32) }], {}, 'publicKeys'],
    ['a private EC key', [{ ...p256, d: B64(32) }], {}, 'publicKeys'],
    ['a private RSA key', [{ ...rsa, d: B64(256), p: B64(128), q: B64(128) }], {}, 'publicKeys'],
    ['a symmetric key (kty oct)', [{ kid: 'oct', kty: 'oct', k: B64(32) }], {}, 'publicKeys'],
    ['an EC curve other than P-256', [{ ...p256, crv: 'P-384', x: B64(48), y: B64(48) }], {}, 'publicKeys'],
    ['an OKP curve other than Ed25519', [{ ...ed25519, crv: 'X25519' }], {}, 'publicKeys'],
    ['a coordinate that is not base64url of the right size', [{ ...p256, x: 'not base64url!' }], {}, 'publicKeys'],
    ['an RSA modulus under 2048 bits', [{ ...rsa, n: B64(128) }], {}, 'publicKeys'],
    ['a key that is not an object', ['-----BEGIN PUBLIC KEY-----'], {}, 'publicKeys'],
    ['keys that are not a list', 'keys', {}, 'publicKeys'],
    ['a key no allowed algorithm can use (RSA with only ES256 allowed)', [rsa], { algorithms: ['ES256'] }, 'publicKeys'],
  ])('rejects %s, naming the field and never a key', (_, publicKeys, extra, field) => {
    const error = expectErr(keyed(publicKeys as unknown[], extra), InvalidCustomerIdentityError);
    expect(error.field).toBe(field);
    expect(JSON.stringify(error)).not.toContain(B64(32));
  });
});

// ADR-0044: the origins of the browser pages that may call the customer routes for this product. Exact origins, no wildcard; https only, except http on loopback for
// local development. An empty list (the default) means no browser page on another origin may use the widget of this product.
describe('the allowed origins of the widget (ADR-0044)', () => {
  const withOrigins = (allowedOrigins: unknown) => parseCustomerIdentity({ ...valid, allowedOrigins } as never);

  it('has none unless the product says so', () => {
    expect(expectOk(parseCustomerIdentity(valid)).allowedOrigins).toEqual([]);
  });

  it('keeps each origin in lower case without a default port, once', () => {
    expect(expectOk(withOrigins(['HTTPS://App.ObraPro.example.com', 'https://app.obrapro.example.com:443', 'https://staging.obrapro.example.com:8443'])).allowedOrigins).toEqual([
      'https://app.obrapro.example.com',
      'https://staging.obrapro.example.com:8443',
    ]);
  });

  it.each([['http://localhost:3523'], ['http://127.0.0.1:5173'], ['http://[::1]:8080'], ['http://localhost']])('accepts %s for local development', (origin) => {
    expect(expectOk(withOrigins([origin])).allowedOrigins).toEqual([origin]);
  });

  it('accepts twenty origins and no more', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `https://app${i}.example.com`);
    expect(expectOk(withOrigins(twenty)).allowedOrigins).toHaveLength(20);
    expect(expectErr(withOrigins([...twenty, 'https://one-more.example.com']), InvalidCustomerIdentityError).field).toBe('allowedOrigins');
  });

  it.each([
    ['http on a public name', 'http://app.obrapro.example.com'],
    ['a path', 'https://app.obrapro.example.com/widget'],
    ['a trailing slash', 'https://app.obrapro.example.com/'],
    ['a query', 'https://app.obrapro.example.com?x=1'],
    ['a fragment', 'https://app.obrapro.example.com#x'],
    ['credentials', 'https://user:pass@app.obrapro.example.com'],
    ['a wildcard', 'https://*.obrapro.example.com'],
    ['a star', '*'],
    ['the null origin', 'null'],
    ['a scheme other than http and https', 'file://app'],
    ['a bare host', 'app.obrapro.example.com'],
    ['text that is not an origin', 'not an origin'],
    ['an empty text', ''],
    ['a value that is not text', 42],
  ])('refuses %s', (_, origin) => {
    expect(expectErr(withOrigins([origin]), InvalidCustomerIdentityError).field).toBe('allowedOrigins');
  });

  it('refuses origins that are not a list', () => {
    expect(expectErr(withOrigins('https://app.obrapro.example.com'), InvalidCustomerIdentityError).field).toBe('allowedOrigins');
  });
});
