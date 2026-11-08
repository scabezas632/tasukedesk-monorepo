import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { SecretSealingNotConfiguredError } from '../../../../shared/domain/secret-sealing.errors.js';
import { EnvelopeSecretSealer } from '../../../../shared/infrastructure/secrets/envelope-secret-sealer.js';
import { LocalKeyring } from '../../../../shared/infrastructure/secrets/local-keyring.js';
import { mcpSigningKeyContextOf } from '../../../application/ports/mcp-signing-key-factory.js';
import { Ed25519McpSigningKeyFactory } from '../ed25519-mcp-signing-key-factory.js';

const createdAt = new Date('2026-11-07T12:00:00.000Z');

describe('Ed25519McpSigningKeyFactory (ADR-0103 §3, Firma)', () => {
  it('generates an Ed25519 key pair: the public half as a JWK, the private half sealed for its organization and kid, never in the clear', async () => {
    const sealer = new EnvelopeSecretSealer(new LocalKeyring({ activeKeyId: 'k', keys: [{ id: 'k', key: randomBytes(32) }] }));
    const factory = new Ed25519McpSigningKeyFactory(sealer, testTenants);

    const key = expectOk(await factory.create(createdAt));

    expect(key.publicJwk).toEqual({ kty: 'OKP', crv: 'Ed25519', x: expect.any(String), kid: key.kid, alg: 'EdDSA', use: 'sig' });
    expect(key.kid).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(key.createdAt).toEqual(createdAt);
    expect(key.privateKey).not.toContain('PRIVATE KEY');
    expect(key.privateKey.startsWith('v1.')).toBe(true);
    const pem = await sealer.unseal(key.privateKey, mcpSigningKeyContextOf(TEST_TENANT_ID, key.kid));
    const privateKey = createPrivateKey(pem);
    expect(privateKey.asymmetricKeyType).toBe('ed25519');
    expect(createPublicKey(privateKey).export({ format: 'jwk' }).x).toBe(key.publicJwk.x);
    await expect(sealer.unseal(key.privateKey, mcpSigningKeyContextOf(OTHER_TENANT_ID, key.kid))).rejects.toThrow('cannot be opened');
  });

  it('gives every key its own kid', async () => {
    const factory = new Ed25519McpSigningKeyFactory(new FakeSecretSealer(), testTenants);

    const first = expectOk(await factory.create(createdAt));
    const second = expectOk(await factory.create(createdAt));

    expect(first.kid).not.toBe(second.kid);
  });

  it('seals for the organization of the context', async () => {
    const sealer = new FakeSecretSealer();
    const factory = new Ed25519McpSigningKeyFactory(sealer, testTenants);

    const key = await inTenant(OTHER_TENANT_ID, async () => expectOk(await factory.create(createdAt)));

    expect(sealer.sealedContexts).toEqual([mcpSigningKeyContextOf(OTHER_TENANT_ID, key.kid)]);
  });

  it('refuses without a master key', async () => {
    const factory = new Ed25519McpSigningKeyFactory(new FakeSecretSealer(false), testTenants);

    expectErr(await factory.create(createdAt), SecretSealingNotConfiguredError);
  });
});
