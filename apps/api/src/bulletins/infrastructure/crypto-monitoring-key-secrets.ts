import { digestsMatch, randomPrefixAndSecret, sha256 } from '../../shared/infrastructure/opaque-secret.js';
import type { GeneratedMonitoringKey, MonitoringKeySecrets } from '../application/ports/monitoring-key-secrets.js';
import type { MonitoringKey } from '../domain/monitoring-connection.js';

/** Fixed shapes make the format unambiguous even though base64url itself contains `_`: the prefix is always 16 hex characters. */
const KEY_FORMAT = /^tsm_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/** `tsm_<prefix>_<secret>` with the material from the OS CSPRNG (ADR-0173 §6); see `opaque-secret.ts` for why the hash is SHA-256. */
export class CryptoMonitoringKeySecrets implements MonitoringKeySecrets {
  generate(): GeneratedMonitoringKey {
    const { prefix, secret } = randomPrefixAndSecret();
    return { plaintext: `tsm_${prefix}_${secret}`, prefix, secretHash: sha256(secret) };
  }

  parse(presented: string): MonitoringKey | undefined {
    const match = KEY_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: sha256(match[2] as string) };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return digestsMatch(presentedHash, storedHash);
  }
}
