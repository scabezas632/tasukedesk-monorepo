import { randomPrefixAndSecret, sha256 } from '../../shared/infrastructure/opaque-secret.js';
import type { PortalSecrets } from '../application/ports/portal-tokens.js';

export class RandomPortalSecrets implements PortalSecrets {
  next(): string {
    return randomPrefixAndSecret().secret;
  }

  digest(value: string): string {
    return sha256(value);
  }
}
