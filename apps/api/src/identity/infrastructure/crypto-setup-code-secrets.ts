import { createHash, randomBytes } from 'node:crypto';
import type { SetupCodeSecrets } from '../application/ports/setup-codes.js';
import { SETUP_CODE_ALPHABET, SETUP_CODE_LENGTH } from '../domain/setup-code.js';

/** ADR-0052 §4: 30 characters of a 32-character alphabet, one random byte each (256 is a multiple of 32: no bias), 150 bits; SHA-256 for the digest. */
export class CryptoSetupCodeSecrets implements SetupCodeSecrets {
  generate(): string {
    return [...randomBytes(SETUP_CODE_LENGTH)].map((byte) => SETUP_CODE_ALPHABET[byte % SETUP_CODE_ALPHABET.length]).join('');
  }

  digestOf(code: string): string {
    return createHash('sha256').update(code, 'utf8').digest('hex');
  }
}
