import { createHash } from 'node:crypto';
import type { ApiKeySecrets, GeneratedApiKey, ParsedApiKey } from '../../src/identity/application/ports/api-key-secrets.js';

const KEY_FORMAT = /^tsk_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/** Deterministic keys (a counter) with the real format, so application tests need no randomness and no infrastructure. */
export class FakeApiKeySecrets implements ApiKeySecrets {
  private counter = 0;

  generate(): GeneratedApiKey {
    this.counter += 1;
    const prefix = this.counter.toString(16).padStart(16, '0');
    const secret = `fake-secret-${this.counter}`.padEnd(43, 'x');
    return { plaintext: `tsk_${prefix}_${secret}`, prefix, secretHash: createHash('sha256').update(secret).digest('hex') };
  }

  parse(presented: string): ParsedApiKey | undefined {
    const match = KEY_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: createHash('sha256').update(match[2] as string).digest('hex') };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return presentedHash === storedHash;
  }
}
