import type { ApiKeySecrets, GeneratedApiKey, ParsedApiKey } from '../application/ports/api-key-secrets.js';
import { digestsMatch, randomPrefixAndSecret, sha256 } from '../../shared/infrastructure/opaque-secret.js';

/** Fixed shapes make the format unambiguous even though base64url itself contains `_`: the prefix is always 16 hex characters. */
const KEY_FORMAT = /^tsk_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/**
 * `tsk_<prefix>_<secret>` with the key material from the OS CSPRNG. Why SHA-256 and not a slow password hash: see `opaque-secret.ts`.
 */
export class CryptoApiKeySecrets implements ApiKeySecrets {
  generate(): GeneratedApiKey {
    const { prefix, secret } = randomPrefixAndSecret();
    return { plaintext: `tsk_${prefix}_${secret}`, prefix, secretHash: sha256(secret) };
  }

  parse(presented: string): ParsedApiKey | undefined {
    const match = KEY_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: sha256(match[2] as string) };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return digestsMatch(presentedHash, storedHash);
  }
}
