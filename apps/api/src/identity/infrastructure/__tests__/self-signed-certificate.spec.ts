import { createPublicKey, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { CLIENT_KEY_CERTIFICATE_DAYS } from '../../domain/oidc-settings.js';
import { RsaClientKeyFactory } from '../oidc/rsa-client-key-factory.js';
import { selfSignedCertificate } from '../oidc/self-signed-certificate.js';

const DAY_MS = 86_400_000;

/** The random bytes of the next serial, when a test plays them; `undefined`: Node's own. */
const serialBytes = vi.hoisted(() => ({ next: undefined as Buffer | undefined }));
vi.mock('node:crypto', async (importOriginal) => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  const randomBytes = (size: number): Buffer => {
    const played = serialBytes.next;
    serialBytes.next = undefined;
    return played === undefined || played.length !== size ? crypto.randomBytes(size) : Buffer.from(played);
  };
  return { ...crypto, randomBytes, default: { ...crypto, randomBytes } };
});

/**
 * F39: Entra ID takes a certificate, not a key set, for `private_key_jwt`. Each client key gets a self-signed X.509 certificate over its own key pair, built with Node's crypto
 * (DER by hand, no new dependency) and checked here with Node's own X.509 parser.
 */
describe('selfSignedCertificate (X.509 v3, RFC 5280)', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const notBefore = new Date('2036-06-01T12:00:00.000Z');
  const notAfter = new Date('2038-06-01T12:00:00.000Z');
  const certificate = (): X509Certificate =>
    new X509Certificate(selfSignedCertificate({ publicKey, privateKey, subject: { commonName: 'acme-entra', organizationalUnit: 'kid-1' }, notBefore, notAfter }));

  it('is signed by its own key (SHA-256 with RSA) and names the same subject and issuer, with nothing of a person', () => {
    const cert = certificate();
    expect(cert.verify(publicKey)).toBe(true);
    expect(cert.subject).toBe('O=Tasuke Desk\nOU=kid-1\nCN=acme-entra');
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.publicKey.export({ format: 'jwk' })).toEqual(publicKey.export({ format: 'jwk' }));
  });

  it('is valid from notBefore to notAfter, an end entity that only signs', () => {
    const cert = certificate();
    expect([new Date(cert.validFrom).toISOString(), new Date(cert.validTo).toISOString()]).toEqual([notBefore.toISOString(), notAfter.toISOString()]);
    expect(cert.ca).toBe(false);
    expect(cert.keyUsage).toEqual(['1.3.6.1.5.5.7.3.2']);
  });

  it('carries a fresh positive serial number each time', () => {
    const [a, b] = [certificate(), certificate()];
    expect(a.serialNumber).not.toBe(b.serialNumber);
    expect(Number.parseInt(a.serialNumber.slice(0, 1), 16)).toBeLessThan(8);
  });

  // About one serial in 128 draws a first byte that is zero once its sign bit is cleared: DER wants an INTEGER in its fewest bytes, and a parser refuses the certificate.
  it.each([
    ['a zero first byte', '00057f0102030405060708090a0b0c0d'],
    ['two zero bytes', '0000ff0102030405060708090a0b0c0d'],
    ['a first byte that is zero once its sign bit is cleared', '80337f0102030405060708090a0b0c0d'],
  ])('encodes a serial drawn with %s as a minimal positive DER integer', (_, hex) => {
    serialBytes.next = Buffer.from(hex, 'hex');
    const cert = certificate();
    expect(Number.parseInt(cert.serialNumber.slice(0, 2), 16)).toBeGreaterThan(0);
    expect(Number.parseInt(cert.serialNumber.slice(0, 1), 16)).toBeLessThan(8);
  });

  it('writes dates after 2049 as GeneralizedTime', () => {
    const late = new X509Certificate(selfSignedCertificate({ publicKey, privateKey, subject: { commonName: 'x', organizationalUnit: 'y' }, notBefore, notAfter: new Date('2051-01-01T00:00:00.000Z') }));
    expect(new Date(late.validTo).toISOString()).toBe('2051-01-01T00:00:00.000Z');
  });
});

describe('RsaClientKeyFactory publishes a certificate with each key (F39)', () => {
  it('certifies the published key for the key\'s lifetime, naming the provider and the key only', async () => {
    const key = expectOk(await new RsaClientKeyFactory(new FakeSecretSealer()).create({ tenantId: TEST_TENANT_ID, slug: 'acme-entra' }, TTL_SAFE_EPOCH));
    const der = Buffer.from(key.certificate?.der ?? '', 'base64');
    const cert = new X509Certificate(der);
    expect(cert.subject).toBe(`O=Tasuke Desk\nOU=${key.kid}\nCN=acme-entra`);
    expect(cert.publicKey.export({ format: 'jwk' })).toEqual(createPublicKey({ key: { kty: 'RSA', n: key.publicJwk['n'] ?? '', e: key.publicJwk['e'] ?? '' }, format: 'jwk' }).export({ format: 'jwk' }));
    expect(key.certificate?.notAfter.getTime()).toBe(TTL_SAFE_EPOCH.getTime() + CLIENT_KEY_CERTIFICATE_DAYS * DAY_MS);
    expect(new Date(cert.validTo).getTime()).toBe(key.certificate?.notAfter.getTime());
    expect(new Date(cert.validFrom).getTime()).toBeLessThanOrEqual(TTL_SAFE_EPOCH.getTime());
    expect(key.publicJwk['x5t#S256']).toBe(Buffer.from(cert.fingerprint256.replaceAll(':', ''), 'hex').toString('base64url'));
  });

  // F56: DER times have whole seconds. A key made at a time with milliseconds must store the validity its certificate carries, not a few milliseconds more.
  it('stores the validity its certificate carries, in whole seconds, for a key made at a time with milliseconds', async () => {
    const createdAt = new Date(TTL_SAFE_EPOCH.getTime() + 1789);
    const key = expectOk(await new RsaClientKeyFactory(new FakeSecretSealer()).create({ tenantId: TEST_TENANT_ID, slug: 'acme-entra' }, createdAt));
    const cert = new X509Certificate(Buffer.from(key.certificate?.der ?? '', 'base64'));
    expect([key.certificate?.notBefore.toISOString(), key.certificate?.notAfter.toISOString()]).toEqual([new Date(cert.validFrom).toISOString(), new Date(cert.validTo).toISOString()]);
    expect([key.certificate?.notBefore.getMilliseconds(), key.certificate?.notAfter.getMilliseconds()]).toEqual([0, 0]);
    expect(key.certificate?.notBefore.getTime()).toBeLessThanOrEqual(createdAt.getTime());
  });
});
