import { createHash } from 'node:crypto';
import type { GeneratedPersonalAccessToken, ParsedPersonalAccessToken, PersonalAccessTokenSecrets } from '../../src/identity/application/ports/personal-access-token-secrets.js';

const TOKEN_FORMAT = /^tsp_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;

/** Deterministic tokens (a counter) with the real `tsp_` format, so application tests need no randomness and no infrastructure. An API key (`tsk_`) is never accepted. */
export class FakePersonalAccessTokenSecrets implements PersonalAccessTokenSecrets {
  private counter = 0;

  generate(): GeneratedPersonalAccessToken {
    this.counter += 1;
    const prefix = this.counter.toString(16).padStart(16, '0');
    const secret = `fake-secret-${this.counter}`.padEnd(43, 'x');
    return { plaintext: `tsp_${prefix}_${secret}`, prefix, secretHash: createHash('sha256').update(secret).digest('hex') };
  }

  parse(presented: string): ParsedPersonalAccessToken | undefined {
    const match = TOKEN_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: createHash('sha256').update(match[2] as string).digest('hex') };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    return presentedHash === storedHash;
  }
}
