import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTPayload, JWTVerifyGetKey } from 'jose';
import { beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { BlockedAddressError } from '../../../shared/infrastructure/jose/public-address.js';
import { JwksTooLargeError } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { CustomerIdentityConfig, CustomerIdentityOwner } from '../../application/ports/customer-token.verifier.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../domain/customer-authentication.errors.js';
import type { CustomerAuthenticationFailureReason } from '../../domain/customer-authentication.errors.js';
import { MAX_TOKEN_CLAIM_KEYS, MAX_TOKEN_CONTEXT_TEXT, MAX_TOKEN_FIELD_OPTIONS } from '../customer-token-data.schema.js';
import { CUSTOMER_AUDIENCE, JoseCustomerTokenVerifier, MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS } from '../jose-customer-token.verifier.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
const GROUP_G = '00000000-0000-7000-8000-0000000000cc';
const ISSUER_A = 'https://auth.acme.example.com';
const ISSUER_B = 'https://auth.other.example.org';
const SECRET_EMAIL = 'jane.secret@acme.example.com';
const SECRET_NAME = 'Jane Secret';
const SECRET_USER = 'user-must-never-leak';
const ALL = ['RS256', 'ES256', 'EdDSA'];
const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const nowSeconds = Math.floor(clock.now().getTime() / 1000);

interface TestKey {
  readonly alg: string;
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly jwk: JWK;
}
async function makeKey(alg: string, kid: string): Promise<TestKey> {
  const { publicKey, privateKey } = await generateKeyPair(alg);
  return { alg, kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: 'sig' } };
}

describe('JoseCustomerTokenVerifier (ADR-0023: the token a product signs for its customer, verified only with that product\'s keys)', () => {
  let rs256: TestKey;
  let es256: TestKey;
  let eddsa: TestKey;
  let stranger: TestKey;
  let otherProductKey: TestKey;
  let verifier: JoseCustomerTokenVerifier;
  const configA = (overrides: Partial<CustomerIdentityConfig> = {}): CustomerIdentityConfig => ({ owner: { productId: PRODUCT_A }, issuer: ISSUER_A, jwksUri: `${ISSUER_A}/jwks.json`, publicKeys: [], algorithms: ALL, allowedOrigins: [], ...overrides });
  const configB: CustomerIdentityConfig = { owner: { productId: PRODUCT_B }, issuer: ISSUER_B, jwksUri: `${ISSUER_B}/jwks.json`, publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] };

  beforeAll(async () => {
    [rs256, es256, eddsa, stranger, otherProductKey] = await Promise.all([makeKey('RS256', 'rs'), makeKey('ES256', 'es'), makeKey('EdDSA', 'ed'), makeKey('ES256', 'stranger'), makeKey('ES256', 'other')]);
    // No network: the key set of product A is local, product B publishes another one.
    const keySets: Record<string, JWTVerifyGetKey> = {
      [`${ISSUER_A}/jwks.json`]: createLocalJWKSet({ keys: [rs256.jwk, es256.jwk, eddsa.jwk] }),
      [`${ISSUER_B}/jwks.json`]: createLocalJWKSet({ keys: [otherProductKey.jwk] }),
    };
    verifier = new JoseCustomerTokenVerifier(clock, (jwksUri) => keySets[jwksUri] as JWTVerifyGetKey);
  });

  async function token(overrides: { key?: TestKey; claims?: Record<string, unknown>; header?: Record<string, unknown>; kid?: string | null } = {}): Promise<string> {
    const key = overrides.key ?? es256;
    const claims = {
      iss: ISSUER_A, aud: CUSTOMER_AUDIENCE, sub: SECRET_USER, email: SECRET_EMAIL, name: SECRET_NAME, iat: nowSeconds, exp: nowSeconds + 300, ...overrides.claims,
    } as JWTPayload; // an `undefined` override drops the claim when serialized
    const header = { alg: key.alg, ...(overrides.kid === null ? {} : { kid: overrides.kid ?? key.kid }), ...overrides.header };
    return new SignJWT(claims).setProtectedHeader(header).sign(key.privateKey);
  }
  const rejection = async (jwt: string, config = configA()): Promise<CustomerAuthenticationFailedError> => expectErr(await verifier.verify(jwt, config), CustomerAuthenticationFailedError);
  const reasonOf = async (jwt: string, config = configA()): Promise<CustomerAuthenticationFailureReason> => (await rejection(jwt, config)).reason;
  const base64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

  it.each(['rs256', 'es256', 'eddsa'] as const)('accepts a valid %s token and answers the claims the contact is made of', async (name) => {
    const key = { rs256, es256, eddsa }[name];
    expect(expectOk(await verifier.verify(await token({ key }), configA()))).toEqual({ externalUserId: SECRET_USER, email: SECRET_EMAIL, displayName: SECRET_NAME, companyScope: false });
  });

  describe('the claims', () => {
    // The contact is looked up and stored by the normalized address (docs/03, step 2); the claim is handed on in that one form so
    // nothing downstream has to remember that a token may spell it with blanks or capitals.
    it('answers the address in its normalized form: blanks trimmed, the host and local part in lower case', async () => {
      const claims = expectOk(await verifier.verify(await token({ claims: { email: '  Jane.SECRET@ACME.Example.com ' } }), configA()));
      expect(claims.email).toBe('jane.secret@acme.example.com');
    });

    it('passes on the company the product names, and companyScope only when it is exactly true', async () => {
      const withCompany = expectOk(await verifier.verify(await token({ claims: { company: '  Acme Construcciones ', companyScope: true } }), configA()));
      expect(withCompany).toMatchObject({ companyName: 'Acme Construcciones', companyScope: true });
      expect(expectOk(await verifier.verify(await token({ claims: { companyScope: false } }), configA())).companyScope).toBe(false);
      expect(expectOk(await verifier.verify(await token({ claims: { company: '   ' } }), configA()))).not.toHaveProperty('companyName'); // a blank company is no company
    });

    it.each([
      ['no sub', { sub: undefined }],
      ['an empty sub', { sub: '' }],
      ['a sub over 255 characters', { sub: 'x'.repeat(256) }],
      ['a sub that is not text', { sub: 12345 }],
      ['no email', { email: undefined }],
      ['an email that is not an address', { email: 'jane' }],
      ['an email that is not text', { email: 42 }],
      ['an email with a display name around it', { email: 'Jane <jane@acme.example.com>' }],
      ['no name', { name: undefined }],
      ['a blank name', { name: '   ' }],
      ['a name over 200 characters', { name: 'x'.repeat(201) }],
      ['a name with a line break', { name: 'Jane\r\nBcc: victim@example.test' }],
      ['a company that is not text', { company: { id: 7 } }],
      ['a company over 200 characters', { company: 'x'.repeat(201) }],
      ['a companyScope that is not a boolean', { companyScope: 'true' }],
    ])('rejects a token with %s', async (_, claims) => {
      expect(await reasonOf(await token({ claims }))).toBe('INVALID_CLAIMS');
    });
  });

  // ADR-0118 §7, §8: a product may sign the options of its HOST fields (`tasuke_fields`) and trusted context (`tasuke_context`) into the token. They are data, never
  // authorization (golden rule 9), and a claim that breaks its schema or its caps fails the verification instead of being truncated in silence.
  describe('the custom field claims (ADR-0118 §7, §8)', () => {
    const options = (count: number, value = (i: number) => `prj_${i}`) => Array.from({ length: count }, (_, i) => ({ value: value(i), label: `Obra ${i}` }));
    const keys = (count: number, entry: (i: number) => unknown) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`field${i}`, entry(i)]));

    it('answers a token without them exactly as before: no token data at all', async () => {
      expect(expectOk(await verifier.verify(await token(), configA()))).not.toHaveProperty('tokenData');
    });

    it('answers the options and the context the product signed, apart from the claims the contact is made of', async () => {
      const claims = expectOk(await verifier.verify(await token({ claims: {
        tasuke_fields: { projectId: { options: [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }] } },
        tasuke_context: { plan: 'enterprise', seats: 42 },
      } }), configA()));
      expect(claims.tokenData).toEqual({
        fieldOptions: { projectId: [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }] },
        context: { plan: 'enterprise', seats: 42 },
      });
      expect(claims).toMatchObject({ externalUserId: SECRET_USER, email: SECRET_EMAIL, displayName: SECRET_NAME, companyScope: false });
    });

    it('answers an empty side for the claim the token does not carry', async () => {
      expect(expectOk(await verifier.verify(await token({ claims: { tasuke_context: { plan: 'pro' } } }), configA())).tokenData).toEqual({ fieldOptions: {}, context: { plan: 'pro' } });
      expect(expectOk(await verifier.verify(await token({ claims: { tasuke_fields: { projectId: { options: [] } } } }), configA())).tokenData).toEqual({ fieldOptions: { projectId: [] }, context: {} });
    });

    it('accepts both claims at their caps', async () => {
      const atCaps = await token({ claims: {
        tasuke_fields: { projectId: { options: options(MAX_TOKEN_FIELD_OPTIONS, (i) => `p${i}`) } },
        tasuke_context: keys(MAX_TOKEN_CLAIM_KEYS, (i) => (i === 0 ? 'x'.repeat(MAX_TOKEN_CONTEXT_TEXT) : i)),
      } });
      const data = expectOk(await verifier.verify(atCaps, configA())).tokenData;
      expect(data?.fieldOptions['projectId']).toHaveLength(MAX_TOKEN_FIELD_OPTIONS);
      expect(Object.keys(data?.context ?? {})).toHaveLength(MAX_TOKEN_CLAIM_KEYS);
      expectOk(await verifier.verify(await token({ claims: { tasuke_fields: { projectId: { options: [{ value: 'v'.repeat(100), label: 'l'.repeat(120) }] } } } }), configA()));
      expectOk(await verifier.verify(await token({ claims: { tasuke_fields: keys(MAX_TOKEN_CLAIM_KEYS, () => ({ options: options(1) })) } }), configA()));
    });

    it('drops what a field entry carries besides its options', async () => {
      const data = expectOk(await verifier.verify(await token({ claims: { tasuke_fields: { projectId: { options: options(1), extra: 'ignored' } } } }), configA())).tokenData;
      expect(data?.fieldOptions).toEqual({ projectId: options(1) });
    });

    it.each([
      ['tasuke_fields that is not an object', { tasuke_fields: [] }],
      ['tasuke_fields with a key outside the catalog pattern', { tasuke_fields: { '1project': { options: options(1) } } }],
      ['tasuke_fields with a prototype key', { tasuke_fields: JSON.parse('{"__proto__":{"options":[]}}') as unknown }],
      ['tasuke_fields with more than 20 keys', { tasuke_fields: keys(MAX_TOKEN_CLAIM_KEYS + 1, () => ({ options: options(1) })) }],
      ['a field without options', { tasuke_fields: { projectId: {} } }],
      ['a field whose options are a bare list', { tasuke_fields: { projectId: options(1) } }],
      ['a field with more than 200 options', { tasuke_fields: { projectId: { options: options(MAX_TOKEN_FIELD_OPTIONS + 1) } } }],
      ['an option value over 100 characters', { tasuke_fields: { projectId: { options: [{ value: 'v'.repeat(101), label: 'Obra' }] } } }],
      ['an empty option value', { tasuke_fields: { projectId: { options: [{ value: '', label: 'Obra' }] } } }],
      ['an option label over 120 characters', { tasuke_fields: { projectId: { options: [{ value: 'prj_1', label: 'l'.repeat(121) }] } } }],
      ['a blank option label', { tasuke_fields: { projectId: { options: [{ value: 'prj_1', label: '   ' }] } } }],
      ['an option value that is not text', { tasuke_fields: { projectId: { options: [{ value: 7, label: 'Obra' }] } } }],
      ['the same option value twice in a field', { tasuke_fields: { projectId: { options: [{ value: 'prj_1', label: 'A' }, { value: 'prj_1', label: 'B' }] } } }],
      ['tasuke_fields over its size cap', { tasuke_fields: keys(MAX_TOKEN_CLAIM_KEYS, (k) => ({ options: options(MAX_TOKEN_FIELD_OPTIONS, (i) => `k${k}_${i}`) })) }],
      ['tasuke_context that is not an object', { tasuke_context: 'enterprise' }],
      ['tasuke_context with a key outside the catalog pattern', { tasuke_context: { 'plan-name': 'pro' } }],
      ['tasuke_context with more than 20 keys', { tasuke_context: keys(MAX_TOKEN_CLAIM_KEYS + 1, (i) => i) }],
      ['a context text over 200 characters', { tasuke_context: { plan: 'x'.repeat(MAX_TOKEN_CONTEXT_TEXT + 1) } }],
      ['a context value that is neither text nor a number', { tasuke_context: { plan: true } }],
      ['a context value that is an object', { tasuke_context: { plan: { tier: 'pro' } } }],
      ['a context value that is null', { tasuke_context: { plan: null } }],
    ])('fails the verification with one constant reason for %s', async (_, claims) => {
      const rejected = await rejection(await token({ claims }));
      expect(rejected.reason).toBe('INVALID_FIELD_CLAIMS');
      expect(rejected.message).toBe('Authentication failed');
    });

    it('never echoes what the claim carried', async () => {
      const rejected = await rejection(await token({ claims: { tasuke_fields: { projectId: { options: [{ value: 'secret-value-canary', label: 'l'.repeat(121) }] } } } }));
      expect(JSON.stringify({ ...rejected, message: rejected.message })).not.toMatch(/secret-value-canary|projectId/);
    });

    // The claims are read only after the token proved to be the product's, for Tasuke and alive: a broken claim never says more about a token than its audience,
    // issuer or lifetime would.
    it.each([
      ['another audience', { aud: 'tasuke-api' }, 'INVALID_CLAIMS'],
      ['another issuer', { iss: ISSUER_B }, 'INVALID_CLAIMS'],
      ['an expired token', { iat: nowSeconds - 400, exp: nowSeconds - 60 }, 'TOKEN_EXPIRED'],
      ['a lifetime over fifteen minutes', { exp: nowSeconds + MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS + 1 }, 'INVALID_CLAIMS'],
      ['claims a contact cannot be made of', { email: 'jane' }, 'INVALID_CLAIMS'],
    ])('answers the reason of %s before looking at a broken custom field claim', async (_, claims, reason) => {
      expect(await reasonOf(await token({ claims: { tasuke_fields: { projectId: {} }, tasuke_context: { plan: null }, ...claims } }))).toBe(reason);
    });
  });

  describe('issuer and audience (golden rule 10: agent and customer tokens are never interchangeable)', () => {
    it.each([
      ['the issuer of another product', { iss: ISSUER_B }],
      ['the issuer of Tasuke\'s own tokens', { iss: 'tasuke' }],
      ['no issuer', { iss: undefined }],
    ])('rejects a token with %s', async (_, claims) => {
      expect(await reasonOf(await token({ claims }))).toBe('INVALID_CLAIMS');
    });

    it.each([
      ['the staff audience of the token exchange', { aud: 'tasuke-agent' }],
      ['the audience of a Tasuke agent access token', { aud: 'tasuke-api' }],
      ['no audience', { aud: undefined }],
      ['an audience list that does not contain tasuke-contact', { aud: ['tasuke-agent', 'other'] }],
      ['the product\'s own audience', { aud: ISSUER_A }],
    ])('rejects a token with %s', async (_, claims) => {
      expect(await reasonOf(await token({ claims }))).toBe('INVALID_CLAIMS');
    });

    it('accepts an audience list that contains tasuke-contact', async () => {
      expectOk(await verifier.verify(await token({ claims: { aud: ['other', CUSTOMER_AUDIENCE] } }), configA()));
    });
  });

  describe('a token of one product never works for another (the keys and the issuer are the product\'s own)', () => {
    it('rejects a token of product A checked with the configuration of product B', async () => {
      expect(['INVALID_CLAIMS', 'UNKNOWN_KEY', 'BAD_SIGNATURE']).toContain(await reasonOf(await token(), configB));
    });

    it('rejects a token signed with the key of product B but carrying the issuer of product A', async () => {
      expect(['UNKNOWN_KEY', 'BAD_SIGNATURE']).toContain(await reasonOf(await token({ key: otherProductKey }), configA()));
    });

    it('rejects a token with the issuer of product B signed with A\'s keys, checked as product B', async () => {
      expect(['UNKNOWN_KEY', 'BAD_SIGNATURE']).toContain(await reasonOf(await token({ claims: { iss: ISSUER_B } }), configB));
    });

    it('rejects a token signed by a key the product does not publish', async () => {
      expect(await reasonOf(await token({ key: stranger, kid: 'es' }))).toBe('BAD_SIGNATURE'); // right kid, wrong key
      expect(await reasonOf(await token({ key: stranger }))).toBe('UNKNOWN_KEY'); // a kid the key set does not hold
    });
  });

  describe('lifetime (short, in minutes: a stolen token serves until it expires)', () => {
    it('rejects an expired token, but tolerates a few seconds of clock skew', async () => {
      expect(await reasonOf(await token({ claims: { iat: nowSeconds - 400, exp: nowSeconds - 60 } }))).toBe('TOKEN_EXPIRED');
      expectOk(await verifier.verify(await token({ claims: { iat: nowSeconds - 300, exp: nowSeconds - 3 } }), configA()));
    });

    it('rejects a token that is not valid yet (nbf), and one issued in the future, beyond the tolerance', async () => {
      expect(await reasonOf(await token({ claims: { nbf: nowSeconds + 60 } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { iat: nowSeconds + 600, exp: nowSeconds + 900 } }))).toBe('INVALID_CLAIMS');
      expectOk(await verifier.verify(await token({ claims: { iat: nowSeconds + 3, exp: nowSeconds + 300 } }), configA()));
    });

    it('requires exp and iat, and a lifetime of at most 15 minutes', async () => {
      expect(MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS).toBe(15 * 60);
      expect(await reasonOf(await token({ claims: { exp: undefined } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { iat: undefined } }))).toBe('INVALID_CLAIMS');
      expectOk(await verifier.verify(await token({ claims: { exp: nowSeconds + MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS } }), configA()));
      expect(await reasonOf(await token({ claims: { exp: nowSeconds + MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS + 1 } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { exp: nowSeconds + 24 * 3600 } }))).toBe('INVALID_CLAIMS');
    });
  });

  describe('algorithms (asymmetric only, and only those the product chose)', () => {
    it('rejects alg none and HMAC algorithms, even with the issuer and audience of the product', async () => {
      const unsecured = `${base64url({ alg: 'none' })}.${base64url({ iss: ISSUER_A, aud: CUSTOMER_AUDIENCE, sub: 's', email: SECRET_EMAIL, name: 'n', iat: nowSeconds, exp: nowSeconds + 60 })}.`;
      expect(await reasonOf(unsecured)).toBe('ALGORITHM_NOT_ALLOWED');
      const hmac = await new SignJWT({ iss: ISSUER_A, aud: CUSTOMER_AUDIENCE, sub: 's', iat: nowSeconds, exp: nowSeconds + 60 }).setProtectedHeader({ alg: 'HS256', kid: 'es' }).sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
      expect(await reasonOf(hmac)).toBe('ALGORITHM_NOT_ALLOWED');
    });

    it('rejects an algorithm the product did not allow, though it is a valid one', async () => {
      expect(await reasonOf(await token({ key: es256 }), configA({ algorithms: ['EdDSA'] }))).toBe('ALGORITHM_NOT_ALLOWED');
      expectOk(await verifier.verify(await token({ key: eddsa }), configA({ algorithms: ['EdDSA'] })));
    });
  });

  it.each([
    ['an empty string', '', 'MALFORMED_TOKEN'],
    ['text that is not a JWT', 'not-a-jwt', 'MALFORMED_TOKEN'],
    ['three segments that are not base64url JSON', 'a.b.c', 'MALFORMED_TOKEN'],
  ] as const)('rejects %s as %s', async (_, jwt, reason) => {
    expect(await reasonOf(jwt)).toBe(reason);
  });

  it('answers a generic, constant message that never echoes the token, the address, the name or the user id', async () => {
    const error = await rejection(await token({ claims: { aud: 'tasuke-agent' } }));
    expect(error.message).toBe('Authentication failed');
    expect(JSON.stringify([error.message, error.reason, error.code])).not.toMatch(new RegExp(`${SECRET_USER}|${SECRET_EMAIL}|${SECRET_NAME}`));
  });

  describe('the key set of the product', () => {
    const failing = (error: Error) => new JoseCustomerTokenVerifier(clock, () => () => Promise.reject(error));

    it.each([
      ['a timeout', new errors.JWKSTimeout(), 'JWKS_TIMEOUT'],
      ['a network failure', new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') }), 'JWKS_FETCH_FAILED'],
      ['a non-200 answer', new errors.JOSEError('Expected 200 OK from the JSON Web Key Set HTTP response'), 'JWKS_FETCH_FAILED'],
      ['a document that is not a key set', new errors.JWKSInvalid('malformed'), 'JWKS_INVALID'],
      ['an address that is not public (the SSRF guard)', new TypeError('fetch failed', { cause: new BlockedAddressError() }), 'JWKS_BLOCKED'],
      ['a key set over the size cap', new TypeError('fetch failed', { cause: new JwksTooLargeError() }), 'JWKS_TOO_LARGE'],
    ] as const)('answers the issuer as unavailable, with a reason code and no content, for %s', async (_, failure, reason) => {
      const error = expectErr(await failing(failure).verify(await token(), configA()), CustomerIdentityUnavailableError);
      expect(error.reason).toBe(reason);
      expect(error.ownerId).toBe(PRODUCT_A); // for the log: whose key set failed
      expect(error.message).toBe('The customer identity service is temporarily unavailable');
      expect(error.message).not.toMatch(/ECONN|fetch|acme/);
    });

    // ADR-0116 §2: a group's widget verifies with the group's identity, so the key set that failed is the group's, named by the group's id and never as a product's.
    it('names the group as the owner of a key set that failed for a group', async () => {
      const error = expectErr(await failing(new errors.JWKSTimeout()).verify(await token(), configA({ owner: { groupId: GROUP_G } })), CustomerIdentityUnavailableError);
      expect(error.ownerId).toBe(GROUP_G);
    });

    // A type-level contract, checked by the typecheck of this file: an owner names exactly one of a product and a group.
    it('takes an owner that is a product or a group, never both and never neither', () => {
      expectTypeOf<{ productId: string }>().toExtend<CustomerIdentityOwner>();
      expectTypeOf<{ groupId: string }>().toExtend<CustomerIdentityOwner>();
      expectTypeOf<{ productId: string; groupId: string }>().not.toExtend<CustomerIdentityOwner>();
      expectTypeOf<Record<string, never>>().not.toExtend<CustomerIdentityOwner>();
    });

    // A bug of ours must surface as a 500, never as a "provider unavailable" 503 that sends operators to look at the product.
    it.each([
      ['a RangeError', new RangeError('bug')],
      ['a programming TypeError', new TypeError("Cannot read properties of undefined (reading 'kty')")],
      ['a bare JOSEError that is not about the key set', new errors.JOSEError('something else went wrong')],
    ])('does not turn %s into either answer: it surfaces as a server error', async (_, fault) => {
      await expect(failing(fault).verify(await token(), configA())).rejects.toBe(fault);
    });

    it('builds the key resolver once per URL (it caches the keys), and not at all for a token that fails before keys are needed', async () => {
      const uris: string[] = [];
      const counting = new JoseCustomerTokenVerifier(clock, (uri) => {
        uris.push(uri);
        return createLocalJWKSet({ keys: [es256.jwk] });
      });
      await counting.verify(await token(), configA());
      await counting.verify(await token(), configA());
      await counting.verify(await token(), configA({ jwksUri: `${ISSUER_A}/rotated.json` })); // a product that rotates to a new URL
      expect(uris).toEqual([`${ISSUER_A}/jwks.json`, `${ISSUER_A}/rotated.json`]);
    });

    it('keeps at most a bounded number of key resolvers, forgetting the oldest (a hostile product list cannot grow it without end)', async () => {
      const uris: string[] = [];
      const bounded = new JoseCustomerTokenVerifier(clock, (uri) => {
        uris.push(uri);
        return createLocalJWKSet({ keys: [es256.jwk] });
      }, { maxKeySets: 2 });
      for (const path of ['one', 'two', 'three', 'one']) await bounded.verify(await token(), configA({ jwksUri: `${ISSUER_A}/${path}.json` }));
      expect(uris).toEqual([`${ISSUER_A}/one.json`, `${ISSUER_A}/two.json`, `${ISSUER_A}/three.json`, `${ISSUER_A}/one.json`]); // "one" was forgotten and built again
    });

    // It forgets the one that was used LEAST recently, not the one that arrived first: a product whose customers keep signing in
    // must not lose its cached keys (and pay a fetch) because other URLs came and went after it.
    it('forgets the key set used least recently, not the oldest: a busy product keeps its cached keys', async () => {
      const uris: string[] = [];
      const bounded = new JoseCustomerTokenVerifier(clock, (uri) => {
        uris.push(uri);
        return createLocalJWKSet({ keys: [es256.jwk] });
      }, { maxKeySets: 2 });
      for (const path of ['one', 'two', 'one', 'three', 'one', 'two']) await bounded.verify(await token(), configA({ jwksUri: `${ISSUER_A}/${path}.json` }));
      // "one" was used again before "three" arrived, so "two" went; "one" is still cached, and "two" is the one built again.
      expect(uris).toEqual([`${ISSUER_A}/one.json`, `${ISSUER_A}/two.json`, `${ISSUER_A}/three.json`, `${ISSUER_A}/two.json`]);
    });
  });

  // ADR-0023 "clave pública configurada" (ADR-0044): a product without a key set publishes its keys in its configuration. The token is verified with THOSE keys
  // only, chosen by kid; nothing is fetched.
  describe('with the public keys the product configured instead of a key set URL', () => {
    const publicOf = ({ kid, kty, crv, x, y, n, e }: JWK) => ({ kid: kid ?? '', kty: kty as 'RSA' | 'EC' | 'OKP', ...(crv === undefined ? {} : { crv }), ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }), ...(n === undefined ? {} : { n }), ...(e === undefined ? {} : { e }) });
    const keyed = (keys: TestKey[]): CustomerIdentityConfig => ({ owner: { productId: PRODUCT_A }, issuer: ISSUER_A, jwksUri: null, publicKeys: keys.map((key) => publicOf(key.jwk)), algorithms: ALL, allowedOrigins: [] });
    const fetching = new JoseCustomerTokenVerifier(clock, () => {
      throw new Error('a configured key is never fetched');
    });

    it.each(['eddsa', 'es256', 'rs256'] as const)('accepts a %s token signed with a configured key, without fetching anything', async (name) => {
      const key = { rs256, es256, eddsa }[name];
      expect(expectOk(await fetching.verify(await token({ key }), keyed([key])))).toMatchObject({ externalUserId: SECRET_USER });
    });

    it('chooses the key of a rotation by kid', async () => {
      const next = await makeKey('EdDSA', 'ed-next');
      expect(expectOk(await fetching.verify(await token({ key: next }), keyed([eddsa, next])))).toMatchObject({ externalUserId: SECRET_USER });
    });

    it('refuses a token signed with a key that is not configured, as an unknown key', async () => {
      expect(await reasonOf(await token({ key: stranger }), keyed([eddsa]))).toBe('UNKNOWN_KEY');
    });

    it('verifies with the keys of the configuration it is given, never with keys of an earlier one', async () => {
      const verifier = new JoseCustomerTokenVerifier(clock);
      expectOk(await verifier.verify(await token({ key: eddsa }), keyed([eddsa])));
      expectErr(await verifier.verify(await token({ key: eddsa }), keyed([es256])), CustomerAuthenticationFailedError);
    });
  });
});
