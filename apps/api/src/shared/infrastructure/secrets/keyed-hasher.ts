import { createHmac, hkdfSync } from 'node:crypto';
import type { KeyedHasher } from '../../application/keyed-hasher.js';
import type { SecretSealingConfig } from './secret-sealing.config.js';

const SALT = 'tasuke-keyed-hash-v1';

/**
 * `KeyedHasher` over the installation's ACTIVE sealing key: one HMAC key per purpose, derived with HKDF-SHA-256, so the master key itself never signs anything
 * and two purposes never share a key. Rotating the active key changes every digest: what is counted by them (the notices of the last 24 hours) starts again.
 */
class HkdfKeyedHasher implements KeyedHasher {
  readonly available = true;
  private readonly keys = new Map<string, Buffer>();

  constructor(private readonly master: Buffer) {}

  digest(purpose: string, value: string): string {
    let key = this.keys.get(purpose);
    if (key === undefined) {
      key = Buffer.from(hkdfSync('sha256', this.master, SALT, purpose, 32));
      this.keys.set(purpose, key);
    }
    return createHmac('sha256', key).update(value, 'utf8').digest('hex');
  }
}

class UnavailableKeyedHasher implements KeyedHasher {
  readonly available = false;

  digest(): undefined {
    return undefined;
  }
}

export function createKeyedHasher(config: SecretSealingConfig): KeyedHasher {
  const active = config.keyring?.keys.find((key) => key.id === config.keyring?.activeKeyId);
  return active === undefined ? new UnavailableKeyedHasher() : new HkdfKeyedHasher(active.key);
}
