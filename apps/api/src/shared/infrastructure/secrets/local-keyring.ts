import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** The id of a master key: written in every sealed value, so it cannot hold the separator of that format (`.`). */
export const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const WRAP_LABEL = 'tasuke-data-key-v1';

export interface KeyringConfig {
  /** The key that wraps every new data key. */
  readonly activeKeyId: string;
  /** Every key that may still unwrap: the active one and the older ones kept for the secrets sealed before a rotation. */
  readonly keys: ReadonlyArray<{ readonly id: string; readonly key: Buffer }>;
}

/** A data key wrapped by a master key: the id of that key and the wrapped bytes. */
export interface WrappedKey {
  readonly keyId: string;
  readonly wrapped: Buffer;
}

/**
 * What envelope encryption needs of a key management system, and nothing more: wrap a data key with the active master key, unwrap it with the key it names. KMS
 * shaped on purpose (a cloud KMS `Encrypt`/`Decrypt` of a data key is the same contract), so a KMS adapter replaces the local keyring without touching the sealer.
 * The `context` is authenticated with the data key (a KMS "encryption context"): a wrapped key only unwraps for the context it was wrapped for.
 */
export interface KeyWrapper {
  readonly activeKeyId: string;
  wrap(dataKey: Buffer, context: string): Promise<WrappedKey>;
  /** Throws when the key is unknown or the wrapped bytes do not authenticate. */
  unwrap(wrapped: WrappedKey, context: string): Promise<Buffer>;
}

const invalid = (): Error => new Error('Invalid secret sealing keyring');
const additionalData = (keyId: string, context: string): Buffer => Buffer.from(`${WRAP_LABEL}\u0000${keyId}\u0000${context}`, 'utf8');

/**
 * The master keys from the installation's configuration (ADR-0046 §4): 256-bit keys that wrap data keys with AES-256-GCM (a random nonce per wrap; nonce, wrapped key
 * and tag travel together). Rotation: a new active key wraps every new data key, and the older keys stay in the keyring as long as a value sealed with them exists.
 */
export class LocalKeyring implements KeyWrapper {
  readonly activeKeyId: string;
  private readonly keys: ReadonlyMap<string, Buffer>;

  constructor(config: KeyringConfig) {
    const keys = new Map<string, Buffer>();
    for (const { id, key } of config.keys) {
      if (!KEY_ID.test(id) || key.length !== KEY_BYTES || keys.has(id)) throw invalid();
      keys.set(id, Buffer.from(key));
    }
    if (!keys.has(config.activeKeyId)) throw invalid();
    this.activeKeyId = config.activeKeyId;
    this.keys = keys;
  }

  async wrap(dataKey: Buffer, context: string): Promise<WrappedKey> {
    const keyId = this.activeKeyId;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.keyOf(keyId), iv);
    cipher.setAAD(additionalData(keyId, context));
    const wrapped = Buffer.concat([iv, cipher.update(dataKey), cipher.final(), cipher.getAuthTag()]);
    return Promise.resolve({ keyId, wrapped });
  }

  async unwrap({ keyId, wrapped }: WrappedKey, context: string): Promise<Buffer> {
    if (wrapped.length !== IV_BYTES + KEY_BYTES + TAG_BYTES) throw new Error('The wrapped data key has the wrong size');
    const decipher = createDecipheriv('aes-256-gcm', this.keyOf(keyId), wrapped.subarray(0, IV_BYTES));
    decipher.setAAD(additionalData(keyId, context));
    decipher.setAuthTag(wrapped.subarray(IV_BYTES + KEY_BYTES));
    return Promise.resolve(Buffer.concat([decipher.update(wrapped.subarray(IV_BYTES, IV_BYTES + KEY_BYTES)), decipher.final()]));
  }

  private keyOf(keyId: string): Buffer {
    const key = this.keys.get(keyId);
    if (key === undefined) throw new Error('The master key is not in the keyring');
    return key;
  }
}
