import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTPayload, JWTVerifyGetKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { EXTERNAL_TOKEN_ALGORITHMS, JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';

const ISSUER = 'https://accounts.example.test';
const OTHER_ISSUER = 'https://other.example.test';
const SECRET_SUBJECT = 'subject-must-never-leak';
const PROVIDERS = [
  { name: 'google', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, audience: 'tasuke-agent' },
  { name: 'bridge', issuer: OTHER_ISSUER, jwksUri: `${OTHER_ISSUER}/jwks`, audience: 'tasuke-agent' },
] as const;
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

describe('JoseExternalTokenVerifier (ADR-0016: external agent tokens, asymmetric only)', () => {
  let rs256: TestKey;
  let es256: TestKey;
  let eddsa: TestKey;
  let stranger: TestKey;
  let verifier: JoseExternalTokenVerifier;

  beforeAll(async () => {
    [rs256, es256, eddsa, stranger] = await Promise.all([makeKey('RS256', 'rs'), makeKey('ES256', 'es'), makeKey('EdDSA', 'ed'), makeKey('ES256', 'stranger')]);
    // No network: the JWKS of the first provider is local, the second one only knows the ES256 key.
    const keySets: Record<string, JWTVerifyGetKey> = {
      [ISSUER]: createLocalJWKSet({ keys: [rs256.jwk, es256.jwk, eddsa.jwk] }),
      [OTHER_ISSUER]: createLocalJWKSet({ keys: [es256.jwk] }),
    };
    verifier = new JoseExternalTokenVerifier(PROVIDERS, clock, (provider) => keySets[provider.issuer] as JWTVerifyGetKey);
  });

  async function token(overrides: { key?: TestKey; claims?: Record<string, unknown>; header?: Record<string, unknown>; kid?: string | null } = {}): Promise<string> {
    const key = overrides.key ?? es256;
    const claims = { iss: ISSUER, aud: 'tasuke-agent', sub: SECRET_SUBJECT, iat: nowSeconds, exp: nowSeconds + 60, ...overrides.claims } as JWTPayload; // an `undefined` override drops the claim when serialized
    const header = { alg: key.alg, ...(overrides.kid === null ? {} : { kid: overrides.kid ?? key.kid }), ...overrides.header };
    return new SignJWT(claims).setProtectedHeader(header).sign(key.privateKey);
  }
  const rejection = async (jwt: string): Promise<AuthenticationFailedError> => expectErr(await verifier.verify(jwt), AuthenticationFailedError);
  const reasonOf = async (jwt: string): Promise<AuthenticationFailureReason> => (await rejection(jwt)).reason;
  const base64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

  it.each(['rs256', 'es256', 'eddsa'] as const)('accepts a valid %s token and maps it to the configured provider name and subject', async (name) => {
    const key = { rs256, es256, eddsa }[name];
    expect(expectOk(await verifier.verify(await token({ key })))).toEqual({ provider: 'google', subject: SECRET_SUBJECT });
  });

  it('matches the issuer per provider, so the same subject maps to the provider whose issuer signed it', async () => {
    const jwt = await token({ claims: { iss: OTHER_ISSUER } });
    expect(expectOk(await verifier.verify(jwt))).toEqual({ provider: 'bridge', subject: SECRET_SUBJECT });
  });

  it('rejects an unknown issuer', async () => {
    expect(await reasonOf(await token({ claims: { iss: 'https://evil.example.test' } }))).toBe('UNKNOWN_ISSUER');
  });

  it('rejects a token signed by a key the issuer does not publish, and a key of another provider', async () => {
    expect(await reasonOf(await token({ key: stranger, kid: 'es' }))).toBe('BAD_SIGNATURE'); // right kid, wrong key
    expect(await reasonOf(await token({ key: stranger }))).toBe('UNKNOWN_KEY'); // kid the JWKS does not hold
    expect(await reasonOf(await token({ key: rs256, claims: { iss: OTHER_ISSUER } }))).toBe('UNKNOWN_KEY'); // key of provider A, issuer B
  });

  it.each([
    ['the customer audience', { aud: 'tasuke-contact' }],
    ['the Tasuke API audience', { aud: 'tasuke-api' }],
    ['no audience', { aud: undefined }],
    ['an audience list that does not contain tasuke-agent', { aud: ['tasuke-contact', 'other'] }],
  ])('rejects %s', async (_, claims) => {
    expect(await reasonOf(await token({ claims }))).toBe('INVALID_CLAIMS');
  });

  it('accepts an audience list that contains tasuke-agent', async () => {
    expectOk(await verifier.verify(await token({ claims: { aud: ['other', 'tasuke-agent'] } })));
  });

  it('rejects an expired token, but tolerates a few seconds of clock skew', async () => {
    expect(await reasonOf(await token({ claims: { exp: nowSeconds - 60 } }))).toBe('TOKEN_EXPIRED');
    expectOk(await verifier.verify(await token({ claims: { exp: nowSeconds - 3 } })));
  });

  it('rejects a token that is not valid yet (nbf), beyond the tolerance', async () => {
    expect(await reasonOf(await token({ claims: { nbf: nowSeconds + 60 } }))).toBe('INVALID_CLAIMS');
    expectOk(await verifier.verify(await token({ claims: { nbf: nowSeconds + 3 } })));
  });

  it('requires sub and exp', async () => {
    expect(await reasonOf(await token({ claims: { sub: undefined } }))).toBe('INVALID_CLAIMS');
    expect(await reasonOf(await token({ claims: { exp: undefined } }))).toBe('INVALID_CLAIMS');
    expect(await reasonOf(await token({ claims: { sub: '' } }))).toBe('INVALID_CLAIMS');
    expect(await reasonOf(await token({ claims: { sub: 'x'.repeat(256) } }))).toBe('INVALID_CLAIMS');
  });

  it('rejects alg none and HMAC algorithms, even with the issuer and audience of a provider', async () => {
    const unsecured = `${base64url({ alg: 'none' })}.${base64url({ iss: ISSUER, aud: 'tasuke-agent', sub: 's', exp: nowSeconds + 60 })}.`;
    expect(await reasonOf(unsecured)).toBe('ALGORITHM_NOT_ALLOWED');
    const hmac = await new SignJWT({ iss: ISSUER, aud: 'tasuke-agent', sub: 's', exp: nowSeconds + 60 }).setProtectedHeader({ alg: 'HS256', kid: 'rs' }).sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
    expect(await reasonOf(hmac)).toBe('ALGORITHM_NOT_ALLOWED');
  });

  it.each([
    ['an empty string', '', 'MALFORMED_TOKEN'],
    ['text that is not a JWT', 'not-a-jwt', 'MALFORMED_TOKEN'],
    ['three segments that are not base64url JSON', 'a.b.c', 'MALFORMED_TOKEN'],
    ['well-formed segments without an issuer', 'e30.e30.e30', 'UNKNOWN_ISSUER'],
  ] as const)('rejects %s as %s', async (_, jwt, reason) => {
    expect(await reasonOf(jwt)).toBe(reason);
  });

  it('keeps the algorithm allowlist frozen: it cannot be widened at runtime', () => {
    expect(Object.isFrozen(EXTERNAL_TOKEN_ALGORITHMS)).toBe(true);
    expect([...EXTERNAL_TOKEN_ALGORITHMS]).toEqual(['RS256', 'ES256', 'EdDSA']);
  });

  it('answers a generic, constant message that never echoes the token or the subject', async () => {
    const error = await rejection(await token({ claims: { aud: 'tasuke-contact' } }));
    expect(error.message).toBe('Authentication failed');
    expect(JSON.stringify([error.message, error.reason])).not.toContain(SECRET_SUBJECT);
  });

  describe('when the key set of the provider cannot be used (the provider is unavailable, not the credential bad)', () => {
    const failing = (error: Error) => new JoseExternalTokenVerifier(PROVIDERS, clock, () => () => Promise.reject(error));
    const fetchError = new TypeError('fetch failed'); // what a refused connection or a DNS failure throws
    const notOk = new errors.JOSEError('Expected 200 OK from the JSON Web Key Set HTTP response'); // a 5xx of the JWKS endpoint

    it.each([
      ['a timeout', new errors.JWKSTimeout(), 'JWKS_TIMEOUT'],
      ['a network failure', fetchError, 'JWKS_FETCH_FAILED'],
      ['a non-200 answer', notOk, 'JWKS_FETCH_FAILED'],
      ['a document that is not a key set', new errors.JWKSInvalid('JSON Web Key Set malformed'), 'JWKS_INVALID'],
    ] as const)('answers IdentityProviderUnavailableError, naming the provider and a reason code, for %s', async (_, failure, reason) => {
      const error = expectErr(await failing(failure).verify(await token()), IdentityProviderUnavailableError);
      expect(error.provider).toBe('google');
      expect(error.reason).toBe(reason);
      expect(error.message).not.toMatch(/google|ECONN|fetch/);
    });

    it('does not turn an unexpected fault into either answer: it surfaces as a server error', async () => {
      await expect(failing(new RangeError('bug')).verify(await token())).rejects.toBeInstanceOf(RangeError);
    });
  });
});
