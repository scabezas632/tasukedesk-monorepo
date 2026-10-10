import { generateKeyPair, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { clientKeyContextOf } from '../../application/ports/client-keys.js';
import type { ClientKeyFactory } from '../../application/ports/client-keys.js';
import type { ClientKey } from '../../domain/oidc-settings.js';

const generate = promisify(generateKeyPair);

/** The algorithm of Tasuke's client assertions: RS256, the one every provider that takes `private_key_jwt` accepts (Entra ID takes RSA only; ES256 is not universal). */
export const CLIENT_ASSERTION_ALGORITHM = 'RS256';
/** 2048-bit RSA: what the providers accept and NIST SP 800-57 keeps acceptable through 2030; a rotation replaces it before then. */
const MODULUS_BITS = 2048;

/** `ClientKeyFactory` with Node's crypto: an RSA key pair, a random `kid`, the private key exported as PKCS #8 and sealed for its provider and kid. */
export class RsaClientKeyFactory implements ClientKeyFactory {
  constructor(private readonly sealer: SecretSealer) {}

  async create(owner: { readonly tenantId: TenantId; readonly slug: string }, createdAt: Date): Promise<Result<ClientKey, SecretSealingNotConfiguredError>> {
    const kid = randomBytes(16).toString('base64url');
    const { publicKey, privateKey } = await generate('rsa', { modulusLength: MODULUS_BITS, publicExponent: 0x10001 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sealed = await this.sealer.seal(pem, clientKeyContextOf(owner.tenantId, owner.slug, kid));
    if (sealed.isErr()) return sealed;
    const { n, e } = publicKey.export({ format: 'jwk' });
    if (typeof n !== 'string' || typeof e !== 'string') throw new Error('An RSA public key exported without its modulus'); // unreachable: Node exports both
    return Ok({ kid, publicJwk: { kty: 'RSA', n, e, kid, alg: CLIENT_ASSERTION_ALGORITHM, use: 'sig' }, privateKey: sealed.unwrap(), createdAt });
  }
}
