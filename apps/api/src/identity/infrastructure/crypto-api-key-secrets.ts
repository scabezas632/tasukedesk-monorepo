import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ApiKeySecrets, GeneratedApiKey, ParsedApiKey } from '../application/ports/api-key-secrets.js';

/** Fixed shapes make the format unambiguous even though base64url itself contains `_`: the prefix is always 16 hex characters. */
const KEY_FORMAT = /^tsk_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIX_BYTES = 8;
const SECRET_BYTES = 32; // 256 bits, 43 base64url characters

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * `tsk_<prefix>_<secret>` with the key material from the OS CSPRNG.
 *
 * Why SHA-256 and not bcrypt/argon2: those are slow on purpose, to make guessing LOW-entropy passwords expensive. The
 * secret here is 256 random bits: guessing it, or reversing a leaked hash, is infeasible however fast the hash is, and
 * every authenticated request pays the hash, so a slow function would only add ~100 ms of CPU per call (and make the
 * endpoint a CPU-exhaustion target). A salt adds nothing either: the secrets are unique and not human-chosen, so there
 * are no rainbow tables or duplicate values to separate. The prefix is not secret; it only finds the row.
 */
export class CryptoApiKeySecrets implements ApiKeySecrets {
  generate(): GeneratedApiKey {
    const prefix = randomBytes(PREFIX_BYTES).toString('hex');
    const secret = randomBytes(SECRET_BYTES).toString('base64url');
    return { plaintext: `tsk_${prefix}_${secret}`, prefix, secretHash: sha256(secret) };
  }

  parse(presented: string): ParsedApiKey | undefined {
    const match = KEY_FORMAT.exec(presented);
    return match === null ? undefined : { prefix: match[1] as string, secretHash: sha256(match[2] as string) };
  }

  matches(presentedHash: string, storedHash: string): boolean {
    // Only full digests: `Buffer.from(garbage, 'hex')` drops what it cannot decode, so two garbage values would both
    // become an empty buffer and compare equal.
    if (!SHA256_HEX.test(presentedHash) || !SHA256_HEX.test(storedHash)) return false;
    return timingSafeEqual(Buffer.from(presentedHash, 'hex'), Buffer.from(storedHash, 'hex')); // both 32 bytes: it throws on different lengths
  }
}
