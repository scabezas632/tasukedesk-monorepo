import { randomBytes } from 'node:crypto';
import { importPKCS8, SignJWT } from 'jose';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { clientKeyContextOf } from '../../application/ports/client-keys.js';
import type { CodeRedemption } from '../../application/ports/oidc-sign-in.js';
import { ClientAuthMethod, signingClientKey } from '../../domain/oidc-settings.js';
import { CLIENT_ASSERTION_ALGORITHM } from './rsa-client-key-factory.js';
import type { ClientAssertionSigner } from './guarded-oidc-token-client.js';

/** RFC 7523 §3: short-lived and single use (a random `jti`). */
const ASSERTION_LIFETIME_SECONDS = 60;

/**
 * Signs the client assertion of `private_key_jwt` (RFC 7523, OIDC Core §9) with the provider's signing key at this moment (F50: a rotated key after its publish grace): `iss` and `sub` the client id, `aud` the token
 * endpoint (the value Entra ID, Okta and Keycloak all accept), a random `jti`, a minute of life. The private key is opened for this signature only.
 */
export function joseClientAssertionSigner(sealer: SecretSealer, clock: Clock): ClientAssertionSigner {
  return async (redemption: CodeRedemption): Promise<string> => {
    const { credentials, clientId, tokenEndpoint } = redemption.provider;
    // F50: the key that signs at this moment: a rotated key only after its publish grace.
    const key = credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? signingClientKey(credentials.keys, clock.now()) : undefined;
    if (key === undefined) throw new Error('A private_key_jwt provider has no signing key'); // the aggregate never keeps one without a key
    const pem = await sealer.unseal(key.privateKey, clientKeyContextOf(redemption.tenantId, redemption.slug, key.kid));
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ jti: randomBytes(16).toString('base64url') })
      .setProtectedHeader({ alg: CLIENT_ASSERTION_ALGORITHM, kid: key.kid, typ: 'JWT' })
      .setIssuer(clientId)
      .setSubject(clientId)
      .setAudience(tokenEndpoint)
      .setIssuedAt(now)
      .setExpirationTime(now + ASSERTION_LIFETIME_SECONDS)
      .sign(await importPKCS8(pem, CLIENT_ASSERTION_ALGORITHM));
  };
}
