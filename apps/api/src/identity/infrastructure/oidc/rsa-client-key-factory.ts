import { createHash, generateKeyPair, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { clientKeyContextOf } from '../../application/ports/client-keys.js';
import type { ClientKeyFactory } from '../../application/ports/client-keys.js';
import { CLIENT_KEY_CERTIFICATE_DAYS } from '../../domain/oidc-settings.js';
import type { UnpublishedClientKey } from '../../domain/oidc-settings.js';
import { selfSignedCertificate } from './self-signed-certificate.js';

const generate = promisify(generateKeyPair);

/** The algorithm of Tasuke's client assertions: RS256, the one every provider that takes `private_key_jwt` accepts (Entra ID takes RSA only; ES256 is not universal). */
export const CLIENT_ASSERTION_ALGORITHM = 'RS256';
/** 2048-bit RSA: what the providers accept and NIST SP 800-57 keeps acceptable through 2030; a rotation replaces it before then. */
const MODULUS_BITS = 2048;
/** A certificate is valid from a little before its key was made: a provider whose clock runs behind must not see it as not yet valid. */
const CLOCK_SKEW_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/** F56: an X.509 time (UTCTime, GeneralizedTime in DER) has whole seconds. Truncated before encoding, so what is stored is exactly what the certificate says. */
const wholeSeconds = (ms: number): Date => new Date(Math.floor(ms / 1000) * 1000);

/**
 * `ClientKeyFactory` with Node's crypto: an RSA key pair, a random `kid`, the private key exported as PKCS #8 and sealed for its provider and kid, and a self-signed certificate
 * of the public key (F39: `x5c` and `x5t#S256` in the published key set, and the PEM a TENANT_ADMIN uploads to Entra ID) valid for `CLIENT_KEY_CERTIFICATE_DAYS`.
 */
export class RsaClientKeyFactory implements ClientKeyFactory {
  constructor(private readonly sealer: SecretSealer) {}

  async create(owner: { readonly tenantId: TenantId; readonly slug: string }, createdAt: Date): Promise<Result<UnpublishedClientKey, SecretSealingNotConfiguredError>> {
    const kid = randomBytes(16).toString('base64url');
    const { publicKey, privateKey } = await generate('rsa', { modulusLength: MODULUS_BITS, publicExponent: 0x10001 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sealed = await this.sealer.seal(pem, clientKeyContextOf(owner.tenantId, owner.slug, kid));
    if (sealed.isErr()) return sealed;
    const { n, e } = publicKey.export({ format: 'jwk' });
    if (typeof n !== 'string' || typeof e !== 'string') throw new Error('An RSA public key exported without its modulus'); // unreachable: Node exports both
    const notBefore = wholeSeconds(createdAt.getTime() - CLOCK_SKEW_MS);
    const notAfter = wholeSeconds(createdAt.getTime() + CLIENT_KEY_CERTIFICATE_DAYS * DAY_MS);
    const der = selfSignedCertificate({ publicKey, privateKey, subject: { commonName: owner.slug, organizationalUnit: kid }, notBefore, notAfter });
    const thumbprint = createHash('sha256').update(der).digest('base64url'); // `x5t#S256`, RFC 7517 §4.9
    return Ok({
      kid,
      publicJwk: { kty: 'RSA', n, e, kid, alg: CLIENT_ASSERTION_ALGORITHM, use: 'sig', 'x5t#S256': thumbprint },
      privateKey: sealed.unwrap(),
      createdAt,
      certificate: { der: der.toString('base64'), notBefore, notAfter },
    });
  }
}
