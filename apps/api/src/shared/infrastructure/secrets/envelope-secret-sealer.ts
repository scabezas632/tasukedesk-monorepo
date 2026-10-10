import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SealedSecret, SecretSealer } from '../../application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../domain/secret-sealing.errors.js';
import { Err, Ok } from '../../kernel/result.js';
import type { Result } from '../../kernel/result.js';
import { KEY_ID } from './local-keyring.js';
import type { KeyWrapper } from './local-keyring.js';

const VERSION = 'v1';
const DATA_KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DATA_LABEL = 'tasuke-sealed-secret-v1';
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The one message of a value that does not open, whatever the reason: it never repeats the value, a key or the context. */
const unopenable = (cause?: unknown): Error => new Error('The sealed secret cannot be opened', cause === undefined ? undefined : { cause });
const additionalData = (keyId: string, context: string): Buffer => Buffer.from(`${DATA_LABEL}\u0000${keyId}\u0000${context}`, 'utf8');

interface ParsedSealed {
  readonly keyId: string;
  readonly wrapped: Buffer;
  readonly payload: Buffer;
}

function parse(sealed: string): ParsedSealed {
  const parts = typeof sealed === 'string' ? sealed.split('.') : [];
  const [version, keyId, wrapped, payload] = parts;
  if (parts.length !== 4 || version !== VERSION || keyId === undefined || !KEY_ID.test(keyId) || wrapped === undefined || payload === undefined) throw unopenable();
  if (!BASE64URL.test(wrapped) || !BASE64URL.test(payload)) throw unopenable();
  const bytes = Buffer.from(payload, 'base64url');
  if (bytes.length < IV_BYTES + TAG_BYTES) throw unopenable();
  return { keyId, wrapped: Buffer.from(wrapped, 'base64url'), payload: bytes };
}

/**
 * `SecretSealer` with envelope encryption (ADR-0046 §4): every secret gets its own random 256-bit data key, the secret is encrypted with it (AES-256-GCM, a random
 * 96-bit nonce, the context and the master key id authenticated as additional data), and the data key is wrapped by the active master key of the `KeyWrapper`.
 *
 * Format, versioned so it can change: `v1.<master key id>.<wrapped data key>.<nonce | ciphertext | tag>`, base64url parts. The master key id lets a rotated keyring
 * open values sealed before the rotation, and lets an operator find what still needs the old key (`needsResealing`).
 */
export class EnvelopeSecretSealer implements SecretSealer {
  readonly available = true;

  constructor(private readonly wrapper: KeyWrapper) {}

  async seal(plaintext: string, context: string): Promise<Result<SealedSecret, SecretSealingNotConfiguredError>> {
    const dataKey = randomBytes(DATA_KEY_BYTES);
    try {
      const { keyId, wrapped } = await this.wrapper.wrap(dataKey, context);
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
      cipher.setAAD(additionalData(keyId, context));
      const payload = Buffer.concat([iv, cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
      return Ok(`${VERSION}.${keyId}.${wrapped.toString('base64url')}.${payload.toString('base64url')}` as SealedSecret);
    } finally {
      dataKey.fill(0);
    }
  }

  async unseal(sealed: SealedSecret, context: string): Promise<string> {
    const { keyId, wrapped, payload } = parse(sealed);
    let dataKey: Buffer;
    try {
      dataKey = await this.wrapper.unwrap({ keyId, wrapped }, context);
    } catch (error) {
      throw unopenable(error instanceof Error ? error.name : undefined);
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', dataKey, payload.subarray(0, IV_BYTES));
      decipher.setAAD(additionalData(keyId, context));
      decipher.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
      return Buffer.concat([decipher.update(payload.subarray(IV_BYTES, payload.length - TAG_BYTES)), decipher.final()]).toString('utf8');
    } catch {
      throw unopenable();
    } finally {
      dataKey.fill(0);
    }
  }

  /** Whether `sealed` was sealed with a master key other than the active one: it opens while that key is in the keyring, and should be sealed again before the key goes. */
  needsResealing(sealed: SealedSecret): boolean {
    return parse(sealed).keyId !== this.wrapper.activeKeyId;
  }
}

/** No master key is configured: nothing is sealed (a typed refusal the caller turns into a problem) and nothing opens (a fault: a sealed value exists without its keyring). */
export class UnconfiguredSecretSealer implements SecretSealer {
  readonly available = false;

  async seal(): Promise<Result<SealedSecret, SecretSealingNotConfiguredError>> {
    return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
  }

  async unseal(): Promise<string> {
    return Promise.reject(new Error('No master key is configured to open sealed secrets'));
  }
}
