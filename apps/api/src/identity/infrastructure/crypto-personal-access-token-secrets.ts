import type { GeneratedPersonalAccessToken, ParsedPersonalAccessToken, PersonalAccessTokenSecrets } from '../application/ports/personal-access-token-secrets.js';
import { digestsMatch, randomPrefixAndSecret, sha256 } from '../../shared/infrastructure/opaque-secret.js';

/** Fixed shapes make the format unambiguous even though base64url itself contains `_`: the prefix is always 16 hex characters. `tsp_`, never the `tsk_` of an API key. */
const TOKEN_FORMAT = /^tsp_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/** `tsp_<prefix>_<secret>` with the material from the OS CSPRNG (ADR-0131 §2); see `opaque-secret.ts` for why the hash is SHA-256. */
export class CryptoPersonalAccessTokenSecrets implements PersonalAccessTokenSecrets {
  generate(): GeneratedPersonalAccessToken {
    const { prefix, secret } = randomPrefixAndSecret();
    return { plaintext: `tsp_${prefix}_${secret}`, prefix, secretHash: sha256(secret) };
  }

  parse(presented: string): ParsedPersonalAccessToken | undefined {
    const match = TOKEN_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: sha256(match[2] as string) };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return digestsMatch(presentedHash, storedHash);
  }
}
