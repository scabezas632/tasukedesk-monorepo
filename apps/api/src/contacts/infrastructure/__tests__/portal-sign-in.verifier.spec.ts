import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTVerifyGetKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { CustomerIdentityConfig } from '../../application/ports/customer-token.verifier.js';
import { CustomerAuthenticationFailedError } from '../../domain/customer-authentication.errors.js';
import { CUSTOMER_AUDIENCE, JoseCustomerTokenVerifier, MAX_PORTAL_TOKEN_LIFETIME_SECONDS, PORTAL_AUDIENCE } from '../jose-customer-token.verifier.js';

const ISSUER = 'https://auth.acme.example.com';
const clock = new FakeClock(new Date('2026-12-28T12:00:00.000Z'));
const now = Math.floor(clock.now().getTime() / 1000);
const config: CustomerIdentityConfig = { owner: { productId: '00000000-0000-7000-8000-0000000000aa' }, issuer: ISSUER, jwksUri: `${ISSUER}/jwks.json`, publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] };

/** ADR-0176 §4: what a product signs so that its customer enters its portal. The rules it shares with the token of the widget are in `jose-customer-token.verifier.spec.ts`. */
describe('the token of a product for its portal', () => {
  let keys: { readonly own: CryptoKey; readonly stranger: CryptoKey };
  let verifier: JoseCustomerTokenVerifier;

  beforeAll(async () => {
    const [own, stranger] = await Promise.all([generateKeyPair('ES256'), generateKeyPair('ES256')]);
    keys = { own: own.privateKey, stranger: stranger.privateKey };
    const jwk: JWK = { ...(await exportJWK(own.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
    verifier = new JoseCustomerTokenVerifier(clock, (): JWTVerifyGetKey => createLocalJWKSet({ keys: [jwk] }));
  });

  const token = (claims: Record<string, unknown> = {}, key = keys.own): Promise<string> =>
    new SignJWT({
      iss: ISSUER, aud: PORTAL_AUDIENCE, sub: 'user-1', email: 'Ana@Example.test', name: 'Ana Pérez', nonce: 'n'.repeat(64), jti: 'token-1', iat: now, exp: now + 300, ...claims,
    }).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).sign(key);
  const reasonOf = async (jwt: string) => expectErr(await verifier.verifyForPortal(jwt, config), CustomerAuthenticationFailedError).reason;

  it('says who the customer is, for which visit, and until when it could be presented again', async () => {
    const signed = expectOk(await verifier.verifyForPortal(await token({ company: ' Constructora Norte ', companyScope: true }), config));
    expect(signed).toEqual({
      customer: { externalUserId: 'user-1', email: 'ana@example.test', displayName: 'Ana Pérez', companyName: 'Constructora Norte', companyScope: true },
      nonce: 'n'.repeat(64),
      jti: 'token-1',
      uselessFrom: new Date((now + 305) * 1000),
    });
  });

  it('has an audience of its own: the token of the widget opens no session, and this one is no token of the widget', async () => {
    expect(PORTAL_AUDIENCE).not.toBe(CUSTOMER_AUDIENCE);
    for (const aud of [CUSTOMER_AUDIENCE, 'tasuke-agent', 'tasuke-api', undefined]) expect(await reasonOf(await token({ aud }))).toBe('INVALID_CLAIMS');
    expect(expectErr(await verifier.verify(await token(), config), CustomerAuthenticationFailedError).reason).toBe('INVALID_CLAIMS');
  });

  it('is only for the portal: one that is for the widget too is refused', async () => {
    expect(await reasonOf(await token({ aud: [CUSTOMER_AUDIENCE, PORTAL_AUDIENCE] }))).toBe('INVALID_CLAIMS');
  });

  it('takes its one audience written as a list, as some libraries sign it', async () => {
    expect(expectOk(await verifier.verifyForPortal(await token({ aud: [PORTAL_AUDIENCE] }), config)).jti).toBe('token-1');
  });

  it.each([
    ['lives longer than 5 minutes', { exp: now + MAX_PORTAL_TOKEN_LIFETIME_SECONDS + 1 }, 'INVALID_CLAIMS'],
    ['was signed in the future', { iat: now + 60, exp: now + 120 }, 'INVALID_CLAIMS'],
    ['expired', { iat: now - 200, exp: now - 10 }, 'TOKEN_EXPIRED'],
    ['has another issuer', { iss: 'https://other.example.com' }, 'INVALID_CLAIMS'],
    ['names no visit', { nonce: undefined }, 'INVALID_CLAIMS'],
    ['names an empty visit', { nonce: '' }, 'INVALID_CLAIMS'],
    ['names a visit that is no text', { nonce: 7 }, 'INVALID_CLAIMS'],
    ['names a visit that is too long', { nonce: 'n'.repeat(256) }, 'INVALID_CLAIMS'],
    ['has no id', { jti: undefined }, 'INVALID_CLAIMS'],
    ['has an empty id', { jti: '' }, 'INVALID_CLAIMS'],
    ['has an id that is no text', { jti: 7 }, 'INVALID_CLAIMS'],
    ['has an id that is too long', { jti: 'j'.repeat(256) }, 'INVALID_CLAIMS'],
    ['names nobody', { sub: undefined }, 'INVALID_CLAIMS'],
    ['has no address', { email: undefined }, 'INVALID_CLAIMS'],
  ])('is refused when it %s', async (_, claims, reason) => {
    expect(await reasonOf(await token(claims))).toBe(reason);
  });

  it('is refused when somebody else signed it', async () => {
    expect(await reasonOf(await token({}, keys.stranger))).toBe('BAD_SIGNATURE');
    expect(await reasonOf('not.a.token')).toBe('MALFORMED_TOKEN');
  });
});
