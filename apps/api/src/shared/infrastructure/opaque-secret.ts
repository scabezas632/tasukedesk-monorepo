import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * What the opaque credentials of Tasuke (service API keys, personal access tokens, the keys of the monitoring tools) share: a random lookup prefix, a 256-bit secret from the OS CSPRNG,
 * the SHA-256 of the secret and its constant-time comparison. The shape of each credential (its scheme and its regular expression) stays with its own class.
 *
 * Why SHA-256 and not bcrypt/argon2: those are slow on purpose, to make guessing LOW-entropy passwords expensive. The secret here is 256 random bits: guessing it,
 * or reversing a leaked hash, is infeasible however fast the hash is, and every authenticated request pays the hash, so a slow function would only add CPU per
 * call (and make the endpoint a CPU-exhaustion target). A salt adds nothing either: the secrets are unique and not human-chosen. The prefix is not secret.
 */
const SHA256_HEX = /^[0-9a-f]{64}$/;
const PREFIX_BYTES = 8;
const SECRET_BYTES = 32; // 256 bits, 43 base64url characters

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export function randomPrefixAndSecret(): { readonly prefix: string; readonly secret: string } {
  return { prefix: randomBytes(PREFIX_BYTES).toString('hex'), secret: randomBytes(SECRET_BYTES).toString('base64url') };
}

/** Constant time, and only for full digests: `Buffer.from(garbage, 'hex')` drops what it cannot decode, so two garbage values would both become an empty buffer and compare equal. */
export function digestsMatch(presentedHash: string, storedHash: string): boolean {
  if (!SHA256_HEX.test(presentedHash) || !SHA256_HEX.test(storedHash)) return false;
  return timingSafeEqual(Buffer.from(presentedHash, 'hex'), Buffer.from(storedHash, 'hex')); // both 32 bytes: it throws on different lengths
}
