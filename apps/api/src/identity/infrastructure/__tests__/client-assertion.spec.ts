import { randomBytes } from 'node:crypto';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import type { JWK } from 'jose';
import { describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { EnvelopeSecretSealer } from '../../../shared/infrastructure/secrets/envelope-secret-sealer.js';
import { LocalKeyring } from '../../../shared/infrastructure/secrets/local-keyring.js';
import type { CodeRedemption } from '../../application/ports/oidc-sign-in.js';
import { CLIENT_KEY_PUBLISH_GRACE_SECONDS, NO_JIT, rotatedKeySignsFrom } from '../../domain/oidc-settings.js';
import { joseClientAssertionSigner } from '../oidc/jose-client-assertion.js';
import { RsaClientKeyFactory } from '../oidc/rsa-client-key-factory.js';

const sealer = new EnvelopeSecretSealer(new LocalKeyring({ activeKeyId: 'k', keys: [{ id: 'k', key: randomBytes(32) }] }));
const clock = new FakeClock(TTL_SAFE_EPOCH);

describe('the client keys and assertions of private_key_jwt (RFC 7523)', () => {
  it('generates an RS256 key pair: a public JWK to publish and the private key sealed for its provider and kid, never in the clear', async () => {
    const key = expectOk(await new RsaClientKeyFactory(sealer).create({ tenantId: TEST_TENANT_ID, slug: 'acme-okta' }, TTL_SAFE_EPOCH));
    expect(key.publicJwk).toEqual({ kty: 'RSA', n: expect.any(String) as string, e: 'AQAB', kid: key.kid, alg: 'RS256', use: 'sig', 'x5t#S256': expect.any(String) as string });
    expect(key.kid).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(key.privateKey.startsWith('v1.k.')).toBe(true);
    expect(key.privateKey).not.toContain('PRIVATE KEY');
    expect(Object.keys(key.publicJwk)).not.toContain('d');
  });

  it('signs an assertion the provider verifies with the published key: iss and sub the client, aud the token endpoint, a jti and a minute of life', async () => {
    const key = expectOk(await new RsaClientKeyFactory(sealer).create({ tenantId: TEST_TENANT_ID, slug: 'acme-okta' }, TTL_SAFE_EPOCH));
    const redemption: CodeRedemption = {
      provider: {
        kind: 'OIDC', issuer: 'https://login.acme.example.com', clientId: 'tasuke', credentials: { method: 'private_key_jwt', keys: [{ ...key, signsFrom: TTL_SAFE_EPOCH }] }, redirectUris: [], allowedDomains: [], jit: NO_JIT,
        authorizationEndpoint: 'https://login.acme.example.com/authorize', tokenEndpoint: 'https://login.acme.example.com/token', jwksUri: 'https://login.acme.example.com/keys', discoveredAt: null,
      },
      tenantId: TEST_TENANT_ID, slug: 'acme-okta', code: 'c', redirectUri: 'https://acme.desk.example.com/cb', codeVerifier: 'v',
    };
    const sign = joseClientAssertionSigner(sealer, clock);
    const [first, second] = [await sign(redemption), await sign(redemption)];
    const { payload } = await jwtVerify(first, createLocalJWKSet({ keys: [key.publicJwk as JWK] }), { issuer: 'tasuke', subject: 'tasuke', audience: 'https://login.acme.example.com/token', currentDate: TTL_SAFE_EPOCH });
    expect([decodeProtectedHeader(first).kid, (payload.exp ?? 0) - (payload.iat ?? 0), typeof payload.jti]).toEqual([key.kid, 60, 'string']);
    const { payload: again } = await jwtVerify(second, createLocalJWKSet({ keys: [key.publicJwk as JWK] }), { currentDate: TTL_SAFE_EPOCH });
    expect(again.jti).not.toBe(payload.jti);
  });

  // F50: a rotated key signs only after its publish grace; until then the previous key does.
  it('signs with the previous key during a rotated key\'s grace, and with the new one after it', async () => {
    const factory = new RsaClientKeyFactory(sealer);
    const old = { ...expectOk(await factory.create({ tenantId: TEST_TENANT_ID, slug: 'acme-okta' }, TTL_SAFE_EPOCH)), signsFrom: TTL_SAFE_EPOCH };
    const rotated = { ...expectOk(await factory.create({ tenantId: TEST_TENANT_ID, slug: 'acme-okta' }, TTL_SAFE_EPOCH)), publishedAt: TTL_SAFE_EPOCH, signsFrom: rotatedKeySignsFrom(TTL_SAFE_EPOCH) };
    const signingClock = new FakeClock(TTL_SAFE_EPOCH);
    const redemption: CodeRedemption = {
      provider: {
        kind: 'OIDC', issuer: 'https://login.acme.example.com', clientId: 'tasuke', credentials: { method: 'private_key_jwt', keys: [rotated, old] }, redirectUris: [], allowedDomains: [], jit: NO_JIT,
        authorizationEndpoint: 'https://login.acme.example.com/authorize', tokenEndpoint: 'https://login.acme.example.com/token', jwksUri: 'https://login.acme.example.com/keys', discoveredAt: null,
      },
      tenantId: TEST_TENANT_ID, slug: 'acme-okta', code: 'c', redirectUri: 'https://acme.desk.example.com/cb', codeVerifier: 'v',
    };
    const sign = joseClientAssertionSigner(sealer, signingClock);
    signingClock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS - 1 });
    expect(decodeProtectedHeader(await sign(redemption)).kid).toBe(old.kid);
    signingClock.advance({ seconds: 1 });
    expect(decodeProtectedHeader(await sign(redemption)).kid).toBe(rotated.kid);
  });
});
