import { createHash } from 'node:crypto';
import type { GeneratedSessionToken, SessionTokens } from '../../src/identity/application/ports/session-tokens.js';

const FORMAT = /^tsr_([A-Za-z0-9_-]{43})$/;
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Deterministic refresh tokens (a counter) with the real format, so application tests need no randomness. */
export class FakeSessionTokens implements SessionTokens {
  private counter = 0;

  generate(): GeneratedSessionToken {
    this.counter += 1;
    const secret = `fake-refresh-${this.counter}`.padEnd(43, 'x');
    return { plaintext: `tsr_${secret}`, hash: sha256(secret) };
  }

  hashOf(presented: string): string | undefined {
    const match = FORMAT.exec(presented);
    return match === null ? undefined : sha256(match[1] as string);
  }
}
