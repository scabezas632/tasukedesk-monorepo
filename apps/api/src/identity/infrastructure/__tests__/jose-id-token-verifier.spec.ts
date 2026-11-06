import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWTPayload, JWTVerifyGetKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { IdTokenExpectation } from '../../application/ports/oidc-sign-in.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import { JoseIdTokenVerifier } from '../oidc/jose-id-token-verifier.js';

const ISSUER = 'https://login.acme.example.com';
const NOW = Math.floor(TTL_SAFE_EPOCH.getTime() / 1000);
const EXPECTED: IdTokenExpectation = { slug: 'acme-entra', issuers: [ISSUER], clientId: 'tasuke-staff', jwksUri: `${ISSUER}/keys`, issuedNotBefore: new Date((NOW - 60) * 1000) };

describe('JoseIdTokenVerifier (OIDC Core §3.1.3.7, ADR-0046 §3)', () => {
  let key: CryptoKey;
  let keys: JWTVerifyGetKey;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const verifier = (): JoseIdTokenVerifier => new JoseIdTokenVerifier(clock, () => Promise.reject(new Error('no network')), () => keys);

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    key = pair.privateKey;
    keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }] });
  });

  const token = (claims: JWTPayload = {}, header: { alg?: string; kid?: string } = {}): Promise<string> =>
    new SignJWT({ iss: ISSUER, aud: 'tasuke-staff', sub: 'subject-1', iat: NOW, exp: NOW + 300, nonce: 'n-1', ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1', ...header }).sign(key);

  it('answers the subject and the claims Tasuke reads', async () => {
    const claims = expectOk(await verifier().verify(await token({ email: 'ada@acme.example.com', email_verified: true, hd: 'acme.example.com', name: 'Ada' }), EXPECTED));
    expect(claims).toEqual({ subject: 'subject-1', nonce: 'n-1', email: 'ada@acme.example.com', emailVerified: true, hostedDomain: 'acme.example.com', name: 'Ada' });
    // ADR-0102 §2.7: the picture claim as it came; whether it is usable is the session's to decide.
    const pictured = expectOk(await verifier().verify(await token({ picture: 'https://lh3.example.com/a.jpg' }), EXPECTED));
    expect(pictured.picture).toBe('https://lh3.example.com/a.jpg');
  });

  it('reads `email_verified` sent as text (some providers do), and treats anything but true as unverified', async () => {
    expect(expectOk(await verifier().verify(await token({ email_verified: 'true' }), EXPECTED)).emailVerified).toBe(true);
    expect(expectOk(await verifier().verify(await token({ email_verified: 'yes' }), EXPECTED)).emailVerified).toBe(false);
    expect(expectOk(await verifier().verify(await token({}), EXPECTED)).emailVerified).toBe(false);
  });

  it('accepts any of the issuers it is given (Google says its issuer with or without the scheme), and an audience list naming the client with `azp`', async () => {
    expectOk(await verifier().verify(await token({ iss: 'accounts.google.com' }), { ...EXPECTED, issuers: ['https://accounts.google.com', 'accounts.google.com'] }));
    expectOk(await verifier().verify(await token({ aud: ['tasuke-staff', 'other'], azp: 'tasuke-staff' }), EXPECTED));
  });

  it.each<[string, JWTPayload, string]>([
    ['another issuer', { iss: 'https://evil.example.com' }, 'INVALID_CLAIMS'],
    ['another audience (a token of another client)', { aud: 'other-client' }, 'INVALID_CLAIMS'],
    ['several audiences without `azp`', { aud: ['tasuke-staff', 'other'] }, 'INVALID_CLAIMS'],
    ['an `azp` that is another client', { azp: 'other-client' }, 'INVALID_CLAIMS'],
    ['an expired token', { iat: NOW - 600, exp: NOW - 60 }, 'TOKEN_EXPIRED'],
    ['a token issued before the attempt started', { iat: NOW - 120 }, 'INVALID_CLAIMS'],
    ['a token issued in the future', { iat: NOW + 60, exp: NOW + 600 }, 'INVALID_CLAIMS'],
    ['an empty subject', { sub: '' }, 'INVALID_CLAIMS'],
    ['a subject longer than 255', { sub: 'x'.repeat(256) }, 'INVALID_CLAIMS'],
  ])('refuses %s', async (_, claims, reason) => {
    const error = expectErr(await verifier().verify(await token(claims), EXPECTED), AuthenticationFailedError);
    expect([error.reason, error.provider]).toEqual([reason, 'acme-entra']);
  });

  it('refuses a key it does not know, and a symmetric signature', async () => {
    expect(expectErr(await verifier().verify(await token({}, { kid: 'k2' }), EXPECTED), AuthenticationFailedError).reason).toBe('UNKNOWN_KEY');
    const hs = await new SignJWT({ iss: ISSUER, aud: 'tasuke-staff', sub: 's', iat: NOW, exp: NOW + 60 }).setProtectedHeader({ alg: 'HS256' }).sign(new Uint8Array(32));
    expectErr(await verifier().verify(hs, EXPECTED), AuthenticationFailedError);
  });

  it('answers a key set that cannot be fetched as the provider being unavailable (503)', async () => {
    const failing = new JoseIdTokenVerifier(clock, () => Promise.reject(new TypeError('fetch failed')));
    const error = expectErr(await failing.verify(await token(), EXPECTED), IdentityProviderUnavailableError);
    expect(error.provider).toBe('acme-entra');
  });

  it('resolves the key set of a provider of the installation apart from the same URL under the strict rule (F38)', async () => {
    const asked: string[] = [];
    const recording = new JoseIdTokenVerifier(clock, () => Promise.reject(new Error('no network')), (jwksUri, rule) => {
      asked.push(`${rule} ${jwksUri}`);
      return keys;
    });
    expectOk(await recording.verify(await token(), { ...EXPECTED, urlRule: 'INSTALLATION' }));
    expectOk(await recording.verify(await token(), EXPECTED));
    expectOk(await recording.verify(await token(), { ...EXPECTED, urlRule: 'INSTALLATION' }));
    expect(asked).toEqual([`INSTALLATION ${ISSUER}/keys`, `STRICT ${ISSUER}/keys`]);
  });
});
