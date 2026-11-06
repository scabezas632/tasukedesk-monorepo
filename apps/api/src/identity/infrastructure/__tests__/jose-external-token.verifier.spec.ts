import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { calculateJwkThumbprint, createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTPayload, JWTVerifyGetKey } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryUsedTokenStore } from '../../../../test/in-memory/in-memory-used-token.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import type { TrustedProvider } from '../../application/ports/agent-tokens.js';
import type { UsedToken } from '../../application/ports/used-token.store.js';
import { EXTERNAL_TOKEN_ALGORITHMS, JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';

const ISSUER = 'https://accounts.example.test';
const OTHER_ISSUER = 'https://other.example.test';
const OIDC_ISSUER = 'https://oidc.example.test';
const SECRET_SUBJECT = 'subject-must-never-leak';
const provider = (slug: string, issuer: string, overrides: Partial<TrustedProvider> = {}): TrustedProvider => ({
  slug, issuer, jwksUri: `${issuer}/jwks`, audience: 'tasuke-agent', requireJti: true, maxTokenAgeSeconds: 60, fetchPolicy: 'INSTALLATION', ...overrides,
});
/** The enabled providers of the organization of the sign-in (ADR-0046 §7): what the use case reads and hands over. */
const PROVIDERS: readonly TrustedProvider[] = [
  provider('google', ISSUER),
  provider('bridge', OTHER_ISSUER),
  // An OIDC provider whose ID tokens have no jti and live an hour (Google): it says so (A8).
  provider('oidc', OIDC_ISSUER, { requireJti: false, maxTokenAgeSeconds: 3600 }),
];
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
  let verifier: { verify: (jwt: string, providers?: readonly TrustedProvider[]) => ReturnType<JoseExternalTokenVerifier['verify']> };
  /** A verifier of the organization whose providers are `PROVIDERS` (unless the call names others). */
  const forOrganization = (inner: JoseExternalTokenVerifier) => ({ verify: (jwt: string, providers: readonly TrustedProvider[] = PROVIDERS) => inner.verify(jwt, providers) });
  let keySetOf: (provider: { issuer: string }) => JWTVerifyGetKey;
  const used = new InMemoryUsedTokenStore(() => clock.now());

  beforeAll(async () => {
    [rs256, es256, eddsa, stranger] = await Promise.all([makeKey('RS256', 'rs'), makeKey('ES256', 'es'), makeKey('EdDSA', 'ed'), makeKey('ES256', 'stranger')]);
    // No network: the JWKS of the first provider is local, the second one only knows the ES256 key.
    const keySets: Record<string, JWTVerifyGetKey> = {
      [ISSUER]: createLocalJWKSet({ keys: [rs256.jwk, es256.jwk, eddsa.jwk] }),
      [OTHER_ISSUER]: createLocalJWKSet({ keys: [es256.jwk] }),
      [OIDC_ISSUER]: createLocalJWKSet({ keys: [es256.jwk] }),
    };
    keySetOf = (provider) => keySets[provider.issuer] as JWTVerifyGetKey;
    verifier = forOrganization(new JoseExternalTokenVerifier(clock, used, keySetOf));
  });

  async function token(overrides: { key?: TestKey; claims?: Record<string, unknown>; header?: Record<string, unknown>; kid?: string | null } = {}): Promise<string> {
    const key = overrides.key ?? es256;
    const claims = { iss: ISSUER, aud: 'tasuke-agent', sub: SECRET_SUBJECT, jti: randomUUID(), iat: nowSeconds, exp: nowSeconds + 60, ...overrides.claims } as JWTPayload; // an `undefined` override drops the claim when serialized
    const header = { alg: key.alg, ...(overrides.kid === null ? {} : { kid: overrides.kid ?? key.kid }), ...overrides.header };
    return new SignJWT(claims).setProtectedHeader(header).sign(key.privateKey);
  }
  const rejection = async (jwt: string): Promise<AuthenticationFailedError> => expectErr(await verifier.verify(jwt), AuthenticationFailedError);
  const reasonOf = async (jwt: string): Promise<AuthenticationFailureReason> => (await rejection(jwt)).reason;
  const base64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

  it.each(['rs256', 'es256', 'eddsa'] as const)('accepts a valid %s token and maps it to the configured provider name and subject', async (name) => {
    const key = { rs256, es256, eddsa }[name];
    expect(expectOk(await verifier.verify(await token({ key })))).toMatchObject({ provider: 'google', subject: SECRET_SUBJECT });
  });

  it('matches the issuer per provider, so the same subject maps to the provider whose issuer signed it', async () => {
    const jwt = await token({ claims: { iss: OTHER_ISSUER } });
    expect(expectOk(await verifier.verify(jwt))).toMatchObject({ provider: 'bridge', subject: SECRET_SUBJECT });
  });

  it('rejects an unknown issuer', async () => {
    expect(await reasonOf(await token({ claims: { iss: 'https://evil.example.test' } }))).toBe('UNKNOWN_ISSUER');
  });

  // ADR-0046 §7: the organization of the sign-in is resolved first; its providers are the only issuers a token may come from. The organization never comes from `iss`.
  describe('the providers of the organization of the sign-in', () => {
    it('refuses a token of an issuer another organization trusts but this one does not', async () => {
      const onlyGoogle = [provider('google', ISSUER)];
      expect((expectErr(await verifier.verify(await token({ claims: { iss: OTHER_ISSUER } }), onlyGoogle), AuthenticationFailedError)).reason).toBe('UNKNOWN_ISSUER');
    });

    it('refuses every token of an organization without an enabled provider, with the same generic failure (ADR-0046 §14)', async () => {
      const error = expectErr(await verifier.verify(await token(), []), AuthenticationFailedError);
      expect([error.message, error.reason]).toEqual(['Authentication failed', 'UNKNOWN_ISSUER']);
    });

    it('answers the slug of THIS organization\'s provider for a shared issuer (Q2)', async () => {
      expect(expectOk(await verifier.verify(await token(), [provider('staff-sso', ISSUER)]))).toMatchObject({ provider: 'staff-sso' });
    });

    it('refuses a token used in one organization when it is presented in another that trusts the same issuer (ADR-0046 §6)', async () => {
      const jwt = await token();
      expectOk(await verifier.verify(jwt, [provider('google', ISSUER)]));
      expect((expectErr(await verifier.verify(jwt, [provider('staff-sso', ISSUER)]), AuthenticationFailedError)).reason).toBe('TOKEN_REPLAYED');
    });

    // F27: any organization may configure any issuer string with keys of its own. The memory of used tokens is bound to the key that verified them, so an
    // organization that copies another's issuer cannot burn the other's jti with tokens it signs itself.
    it('does not let a token signed by another organization\'s own keys, under the same issuer string, burn this organization\'s jti', async () => {
      const store = new InMemoryUsedTokenStore(() => clock.now());
      const keys: Record<string, JWTVerifyGetKey> = { [`${ISSUER}/jwks`]: createLocalJWKSet({ keys: [es256.jwk] }), 'https://keys.mallory.example.com/jwks': createLocalJWKSet({ keys: [stranger.jwk] }) };
      const byKeySet = new JoseExternalTokenVerifier(clock, store, (p) => keys[p.jwksUri] as JWTVerifyGetKey);
      const jti = randomUUID();
      const mallory = [provider('copycat', ISSUER, { jwksUri: 'https://keys.mallory.example.com/jwks' })];
      expectOk(await byKeySet.verify(await token({ key: stranger, claims: { jti } }), mallory));
      expectOk(await byKeySet.verify(await token({ claims: { jti } }), [provider('google', ISSUER)])); // the genuine token of the issuer still works once
      expect((expectErr(await byKeySet.verify(await token({ claims: { jti } }), [provider('google', ISSUER)]), AuthenticationFailedError)).reason).toBe('TOKEN_REPLAYED');
    });

    // F33: the memory is bound to the key that verified the token (its RFC 7638 thumbprint), not to the text of a URL: organizations that trust the same keys share it whatever
    // spelling of the key set URL they wrote (a trailing slash, the case of the host, a query string).
    it.each([
      ['a trailing slash', `${ISSUER}/jwks/`],
      ['the case of the host', 'https://ACCOUNTS.example.test/jwks'],
      ['a query string', `${ISSUER}/jwks?v=1`],
    ])('refuses a token used in one organization when another names the same keys with %s in the key set URL', async (_, spelling) => {
      const store = new InMemoryUsedTokenStore(() => clock.now());
      const sameKeys = (): JWTVerifyGetKey => createLocalJWKSet({ keys: [es256.jwk] }); // a resolver per URL, as in production
      const byKey = new JoseExternalTokenVerifier(clock, store, sameKeys);
      const jwt = await token();
      expectOk(await byKey.verify(jwt, [provider('google', ISSUER)]));
      expect((expectErr(await byKey.verify(jwt, [provider('staff-sso', ISSUER, { jwksUri: spelling })]), AuthenticationFailedError)).reason).toBe('TOKEN_REPLAYED');
    });

    it('applies the audience the provider sets for its kind', async () => {
      const other = [provider('google', ISSUER, { audience: 'tasuke-staff-client' })];
      expect((expectErr(await verifier.verify(await token(), other), AuthenticationFailedError)).reason).toBe('INVALID_CLAIMS');
      expectOk(await verifier.verify(await token({ claims: { aud: 'tasuke-staff-client' } }), other));
    });
  });

  // ADR-0046 §7: key sets are kept per (fetch policy, key set URL), shared by every organization and provider that names the same ones, in a bounded LRU.
  describe('the key sets it keeps', () => {
    it('makes one key set per fetch policy and URL, shared by the organizations that name them, and forgets the least recently used beyond its bound', async () => {
      const made: string[] = [];
      const keys = createLocalJWKSet({ keys: [es256.jwk] });
      const counting = new JoseExternalTokenVerifier(clock, new InMemoryUsedTokenStore(), (p) => (made.push(`${p.fetchPolicy} ${p.jwksUri}`), keys), { maxKeySets: 2 });
      const a = provider('google', ISSUER);
      await counting.verify(await token(), [a]);
      await counting.verify(await token(), [{ ...a, slug: 'staff-sso' }]); // another organization, the same URL and policy
      expect(made).toEqual([`INSTALLATION ${ISSUER}/jwks`]);
      await counting.verify(await token(), [{ ...a, fetchPolicy: 'STRICT' }]); // the same URL configured by an organization: never the installation's looser fetch
      await counting.verify(await token({ claims: { iss: OTHER_ISSUER } }), [provider('bridge', OTHER_ISSUER)]); // a third set: the bound forgets the first
      await counting.verify(await token(), [a]);
      expect(made).toEqual([`INSTALLATION ${ISSUER}/jwks`, `STRICT ${ISSUER}/jwks`, `INSTALLATION ${OTHER_ISSUER}/jwks`, `INSTALLATION ${ISSUER}/jwks`]);
    });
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

  // A8: a bridge token is a bearer credential that lives up to a minute; the API makes it work once and keeps its life short, per provider.
  describe('single use and short life of the token', () => {
    it('accepts a token once and refuses the same token again, as replayed', async () => {
      const jwt = await token();
      expectOk(await verifier.verify(jwt));
      expect(await reasonOf(jwt)).toBe('TOKEN_REPLAYED');
      expect(await reasonOf(jwt)).toBe('TOKEN_REPLAYED');
    });

    it('refuses a replay with the generic error: no jti, no subject, no token in what it says', async () => {
      const jti = 'jti-that-must-never-leak';
      const jwt = await token({ claims: { jti } });
      expectOk(await verifier.verify(jwt));
      const error = await rejection(jwt);
      expect(error.message).toBe('Authentication failed');
      expect(JSON.stringify([error.message, error.reason, error.provider])).not.toMatch(new RegExp(`${jti}|${SECRET_SUBJECT}`));
    });

    it('gives the claim back on release, so the same token verifies again once, and a token without jti has nothing to release', async () => {
      const jwt = await token();
      const identity = expectOk(await verifier.verify(jwt));
      expect(await reasonOf(jwt)).toBe('TOKEN_REPLAYED');
      await identity.release?.();
      expectOk(await verifier.verify(jwt));
      expect(await reasonOf(jwt)).toBe('TOKEN_REPLAYED');
      const noJti = expectOk(await verifier.verify(await token({ claims: { iss: OIDC_ISSUER, jti: undefined, exp: nowSeconds + 3600 } })));
      expect(noJti.release).toBeUndefined();
    });

    it('lets concurrent presentations of one token win once', async () => {
      const jwt = await token();
      const results = await Promise.all(Array.from({ length: 10 }, () => verifier.verify(jwt)));
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
    });

    it('scopes a jti to its issuer', async () => {
      const jti = randomUUID();
      expectOk(await verifier.verify(await token({ claims: { jti } })));
      expectOk(await verifier.verify(await token({ claims: { jti, iss: OTHER_ISSUER } })));
    });

    it('requires a jti where the provider has not said otherwise', async () => {
      expect(await reasonOf(await token({ claims: { jti: undefined } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { jti: '' } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { jti: 'x'.repeat(256) } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { jti: 42 } }))).toBe('INVALID_CLAIMS');
    });

    it('accepts a token without a jti from a provider configured with requireJti false', async () => {
      const jwt = await token({ claims: { iss: OIDC_ISSUER, jti: undefined, exp: nowSeconds + 3600 } });
      expect(expectOk(await verifier.verify(jwt))).toEqual({ provider: 'oidc', subject: SECRET_SUBJECT });
      expectOk(await verifier.verify(jwt)); // nothing identifies it, so nothing can be remembered: its short life is the only guard
    });

    it('answers the name of the hand-off when the product sends one (ADR-0102 §3.2), and nothing for an empty or non-text one', async () => {
      const named = async (name: unknown) => expectOk(await verifier.verify(await token({ claims: { iss: OIDC_ISSUER, jti: undefined, exp: nowSeconds + 3600, name } })));
      expect(await named('Ada Lovelace')).toEqual({ provider: 'oidc', subject: SECRET_SUBJECT, name: 'Ada Lovelace' });
      expect(await named('')).toEqual({ provider: 'oidc', subject: SECRET_SUBJECT });
      expect(await named(42)).toEqual({ provider: 'oidc', subject: SECRET_SUBJECT });
    });

    it('still remembers the jti of such a provider when the token carries one', async () => {
      const jwt = await token({ claims: { iss: OIDC_ISSUER, exp: nowSeconds + 3600 } });
      expectOk(await verifier.verify(jwt));
      expect(await reasonOf(jwt)).toBe('TOKEN_REPLAYED');
    });

    it('refuses a token that lives longer than the provider allows (60 seconds by default), and one without iat', async () => {
      expectOk(await verifier.verify(await token({ claims: { exp: nowSeconds + 60 } })));
      expect(await reasonOf(await token({ claims: { exp: nowSeconds + 61 } }))).toBe('TOKEN_TOO_LONG_LIVED');
      expect(await reasonOf(await token({ claims: { exp: nowSeconds + 3600 } }))).toBe('TOKEN_TOO_LONG_LIVED');
      expect(await reasonOf(await token({ claims: { iat: undefined } }))).toBe('INVALID_CLAIMS');
    });

    it('refuses a token issued in the future: a far-future iat must not stretch its life to a far-future exp', async () => {
      const farFuture = nowSeconds + 86_400;
      // exp - iat is within the age, but the token would be usable for a day.
      expect(await reasonOf(await token({ claims: { iat: farFuture, exp: farFuture + 60 } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { iss: OIDC_ISSUER, jti: undefined, iat: farFuture, exp: farFuture + 3600 } }))).toBe('INVALID_CLAIMS');
      expect(await reasonOf(await token({ claims: { iat: nowSeconds + 6, exp: nowSeconds + 66 } }))).toBe('INVALID_CLAIMS'); // just beyond the 5 s tolerance
    });

    it('tolerates the clock skew on iat, and still caps the remaining life at the age plus the tolerance', async () => {
      expectOk(await verifier.verify(await token({ claims: { iat: nowSeconds + 5, exp: nowSeconds + 65 } })));
      // exp - now above max + tolerance can only come with an iat beyond the tolerance (or an exp - iat above the max): both are refused.
      expect(await reasonOf(await token({ claims: { iat: nowSeconds + 5, exp: nowSeconds + 66 } }))).toBe('TOKEN_TOO_LONG_LIVED');
    });

    it('applies the life of each provider: an hour for the OIDC one, not a second more', async () => {
      expectOk(await verifier.verify(await token({ claims: { iss: OIDC_ISSUER, exp: nowSeconds + 3600 } })));
      expect(await reasonOf(await token({ claims: { iss: OIDC_ISSUER, exp: nowSeconds + 3601 } }))).toBe('TOKEN_TOO_LONG_LIVED');
      expect(await reasonOf(await token({ claims: { iss: OIDC_ISSUER, jti: undefined, iat: undefined } }))).toBe('INVALID_CLAIMS');
    });

    it('remembers nothing of a token it refused for another reason, so a corrected token is not blocked', async () => {
      const store = new InMemoryUsedTokenStore(() => clock.now());
      const keys = createLocalJWKSet({ keys: [es256.jwk] });
      const strict = forOrganization(new JoseExternalTokenVerifier(clock, store, () => keys));
      const jti = randomUUID();
      expectErr(await strict.verify(await token({ claims: { jti, exp: nowSeconds + 3600 } })), AuthenticationFailedError); // too long-lived
      expectErr(await strict.verify(await token({ key: stranger, kid: 'es', claims: { jti } })), AuthenticationFailedError); // bad signature
      expect(store.size()).toBe(0);
      expectOk(await strict.verify(await token({ claims: { jti } })));
    });

    it('keeps the entry until the token could no longer verify, clock tolerance included', async () => {
      const claimed: Array<{ issuer: string; verifyingKey: string; expiresAt: Date }> = [];
      const spy = { claim: (token: UsedToken, expiresAt: Date) => (claimed.push({ issuer: token.issuer, verifyingKey: token.verifyingKey, expiresAt }), Promise.resolve(true)), release: () => Promise.resolve() };
      const keys = createLocalJWKSet({ keys: [es256.jwk] });
      const recording = new JoseExternalTokenVerifier(clock, spy, () => keys);
      expectOk(await recording.verify(await token(), PROVIDERS));
      expect(claimed).toHaveLength(1);
      // the issuer and the thumbprint of the verifying key, not the slug of one organization's provider nor the text of its URL (ADR-0046 §6, F27, F33)
      expect(claimed[0]).toMatchObject({ issuer: ISSUER, verifyingKey: await calculateJwkThumbprint(es256.jwk, 'sha256') });
      expect(claimed[0]?.expiresAt.getTime()).toBeGreaterThanOrEqual((nowSeconds + 60 + 5) * 1000);
    });

    it('does not accept a token on a guess: a store that cannot answer surfaces as a server error', async () => {
      const broken = { claim: () => Promise.reject(new Error('the store is down')), release: () => Promise.resolve() };
      const keys = createLocalJWKSet({ keys: [es256.jwk] });
      await expect(new JoseExternalTokenVerifier(clock, broken, () => keys).verify(await token(), PROVIDERS)).rejects.toThrow('the store is down');
    });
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
    const failing = (error: Error) => forOrganization(new JoseExternalTokenVerifier(clock, new InMemoryUsedTokenStore(), () => () => Promise.reject(error)));
    const fetchError = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:1') }); // what a refused connection or a DNS failure throws
    const notOk = new errors.JOSEError('Expected 200 OK from the JSON Web Key Set HTTP response'); // a 5xx of the JWKS endpoint
    const notJson = new errors.JOSEError('Failed to parse the JSON Web Key Set HTTP response as JSON');

    it.each([
      ['a timeout', new errors.JWKSTimeout(), 'JWKS_TIMEOUT'],
      ['a network failure', fetchError, 'JWKS_FETCH_FAILED'],
      ['a non-200 answer', notOk, 'JWKS_FETCH_FAILED'],
      ['an answer that is not JSON', notJson, 'JWKS_FETCH_FAILED'],
      ['a document that is not a key set', new errors.JWKSInvalid('JSON Web Key Set malformed'), 'JWKS_INVALID'],
    ] as const)('answers IdentityProviderUnavailableError, naming the provider and a reason code, for %s', async (_, failure, reason) => {
      const error = expectErr(await failing(failure).verify(await token()), IdentityProviderUnavailableError);
      expect(error.provider).toBe('google');
      expect(error.reason).toBe(reason);
      expect(error.message).not.toMatch(/google|ECONN|fetch/);
    });

    // A TypeError or a bare JOSEError is only an outage when it says so. Anything else is OUR bug: it must surface as a
    // generic 500, never as a "provider unavailable" 503 that sends operators to look at the provider.
    it.each([
      ['a RangeError', new RangeError('bug')],
      ['a programming TypeError (undefined access)', new TypeError("Cannot read properties of undefined (reading 'kty')")],
      ['a TypeError about a key that cannot be used', new TypeError('Key for the ES256 algorithm must be of type CryptoKey')],
      ['a bare JOSEError that is not about the key set', new errors.JOSEError('something else went wrong')],
    ])('does not turn %s into either answer: it surfaces as a server error', async (_, fault) => {
      await expect(failing(fault).verify(await token())).rejects.toBe(fault);
    });
  });

  // The real `jose` remote key set against a local server: the three outages that exist in practice, with the errors
  // jose really throws (so a jose upgrade that changes a message fails here, not in production).
  describe('against a real HTTP key set endpoint', () => {
    let server: Server;
    let respond: (res: ServerResponse) => void = () => undefined;
    let jwksUri = '';

    beforeAll(async () => {
      server = createServer((_, res) => respond(res));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      jwksUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks`;
    });
    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // The default key resolver: jose's remote key set over the guarded fetch, with the policy of the provider (ADR-0046 §9).
    const remote = (uri: string, fetchPolicy: TrustedProvider['fetchPolicy'] = 'INSTALLATION') => ({
      verify: (jwt: string) => new JoseExternalTokenVerifier(clock, new InMemoryUsedTokenStore()).verify(jwt, [{ ...provider('google', ISSUER), jwksUri: uri, fetchPolicy }]),
    });
    const reasonFor = async (verifier: { verify: (jwt: string) => ReturnType<JoseExternalTokenVerifier['verify']> }) => expectErr(await verifier.verify(await token()), IdentityProviderUnavailableError).reason;

    // ADR-0046 §9: the key set of every provider goes through the guarded fetch. The installation's own providers may name loopback (the development identity
    // provider); a provider an organization configures may not, and neither may name a private address. Refused before any connection: no network here.
    it.each([
      ['an organization\'s provider on loopback', 'https://127.0.0.1/jwks', 'STRICT'],
      ['an organization\'s provider on a private address', 'https://10.255.255.1/jwks', 'STRICT'],
      ['an organization\'s provider on the cloud metadata address', 'https://169.254.169.254/jwks', 'STRICT'],
      ['an installation provider on a private address', 'http://10.255.255.1/jwks', 'INSTALLATION'],
    ] as const)('refuses %s as JWKS_BLOCKED', async (_, uri, policy) => {
      expect(await reasonFor(remote(uri, policy))).toBe('JWKS_BLOCKED');
    });

    it('follows no redirect, even to the same server', async () => {
      respond = (res) => res.writeHead(302, { Location: '/elsewhere' }).end();
      expect(await reasonFor(remote(jwksUri))).toBe('JWKS_FETCH_FAILED');
    });

    it('refuses a key set over the size cap as JWKS_TOO_LARGE', async () => {
      respond = (res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [], padding: 'x'.repeat(70 * 1024) }));
      expect(await reasonFor(remote(jwksUri))).toBe('JWKS_TOO_LARGE');
    });

    it('reports a 5xx answer as JWKS_FETCH_FAILED', async () => {
      respond = (res) => res.writeHead(503).end('down');
      expect(await reasonFor(remote(jwksUri))).toBe('JWKS_FETCH_FAILED');
    });

    it('reports an answer that is not JSON as JWKS_FETCH_FAILED', async () => {
      respond = (res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('<html>not json</html>');
      expect(await reasonFor(remote(jwksUri))).toBe('JWKS_FETCH_FAILED');
    });

    it('reports a JSON document that is not a key set as JWKS_INVALID', async () => {
      respond = (res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"keys":"nope"}');
      expect(await reasonFor(remote(jwksUri))).toBe('JWKS_INVALID');
    });

    // A refused connection and a reset one both surface as the same `TypeError('fetch failed')`. The test drops the
    // connection instead of refusing it: "close a server, then connect to its port" races with every other test file
    // that listens on port 0 in parallel (the port can be taken in between), while this server keeps its port for the
    // whole test, so nobody else can answer.
    it('reports a connection the provider drops before answering as JWKS_FETCH_FAILED', async () => {
      const dropping = createNetServer((socket) => socket.destroy());
      await new Promise<void>((resolve) => dropping.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = dropping.address() as AddressInfo;
        expect(await reasonFor(remote(`http://127.0.0.1:${port}/jwks`))).toBe('JWKS_FETCH_FAILED');
      } finally {
        await new Promise<void>((resolve) => dropping.close(() => resolve()));
      }
    });
  });
});
