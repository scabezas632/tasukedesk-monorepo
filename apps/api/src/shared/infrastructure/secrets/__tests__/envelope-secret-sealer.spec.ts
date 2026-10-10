import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SealedSecret, SecretSealer } from '../../../application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../../domain/secret-sealing.errors.js';
import { EnvelopeSecretSealer, UnconfiguredSecretSealer } from '../envelope-secret-sealer.js';
import { LocalKeyring } from '../local-keyring.js';

const KEY_A = randomBytes(32);
const KEY_B = randomBytes(32);
const CONTEXT = 'identity-provider:0199a1b2-0000-7000-8000-000000000001:client-secret';

const sealerWith = (activeKeyId: string, keys: Record<string, Buffer>): EnvelopeSecretSealer =>
  new EnvelopeSecretSealer(new LocalKeyring({ activeKeyId, keys: Object.entries(keys).map(([id, key]) => ({ id, key })) }));

async function sealed(sealer: EnvelopeSecretSealer, plaintext: string, context = CONTEXT): Promise<SealedSecret> {
  const result = await sealer.seal(plaintext, context);
  if (result.isErr()) throw new Error('expected the secret to be sealed');
  return result.unwrap();
}

/** Flips one character of the part at `index` (a base64url text), keeping it base64url. */
function tampered(value: SealedSecret, index: number): SealedSecret {
  const parts = value.split('.');
  const part = parts[index] ?? '';
  const middle = Math.floor(part.length / 2);
  parts[index] = `${part.slice(0, middle)}${part[middle] === 'A' ? 'B' : 'A'}${part.slice(middle + 1)}`;
  return parts.join('.') as SealedSecret;
}

describe('EnvelopeSecretSealer (ADR-0046 §4: AES-256-GCM envelope, a data key per secret, wrapped by a master key of the keyring)', () => {
  it('seals a secret into versioned text that names the key and never contains the plaintext, and opens it again', async () => {
    const sealer = sealerWith('2026-a', { '2026-a': KEY_A });
    const value = await sealed(sealer, 'client-secret-CANARY');
    expect(value.startsWith('v1.2026-a.')).toBe(true);
    expect(value.split('.')).toHaveLength(4);
    expect(value).not.toContain('client-secret-CANARY');
    expect(Buffer.from(value).includes(Buffer.from('CANARY'))).toBe(false);
    expect(await sealer.unseal(value, CONTEXT)).toBe('client-secret-CANARY');
  });

  it('uses a fresh data key and nonce for every secret: the same plaintext never seals twice the same way', async () => {
    const sealer = sealerWith('2026-a', { '2026-a': KEY_A });
    const first = await sealed(sealer, 'same');
    const second = await sealed(sealer, 'same');
    expect(first).not.toBe(second);
    expect(first.split('.')[2]).not.toBe(second.split('.')[2]); // the wrapped data keys differ
  });

  it('keeps any text, unicode and long values included', async () => {
    const sealer = sealerWith('k', { k: KEY_A });
    for (const plaintext of ['ñandú 🔑', 'x'.repeat(16 * 1024), '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----']) {
      expect(await sealer.unseal(await sealed(sealer, plaintext), CONTEXT)).toBe(plaintext);
    }
  });

  it('binds the secret to its context: a value moved to another row does not open', async () => {
    const sealer = sealerWith('k', { k: KEY_A });
    const value = await sealed(sealer, 'secret');
    await expect(sealer.unseal(value, `${CONTEXT}-other`)).rejects.toThrow('The sealed secret cannot be opened');
  });

  it.each([
    ['the wrapped data key', 2],
    ['the ciphertext', 3],
  ])('refuses a value whose %s was altered (GCM authentication)', async (_, index) => {
    const sealer = sealerWith('k', { k: KEY_A });
    await expect(sealer.unseal(tampered(await sealed(sealer, 'secret'), index), CONTEXT)).rejects.toThrow('The sealed secret cannot be opened');
  });

  it('refuses a value claiming another key id of the keyring than the one that sealed it', async () => {
    const sealer = sealerWith('a', { a: KEY_A, b: KEY_B });
    const value = await sealed(sealer, 'secret');
    await expect(sealer.unseal(value.replace('v1.a.', 'v1.b.') as SealedSecret, CONTEXT)).rejects.toThrow('The sealed secret cannot be opened');
  });

  it.each([
    ['an unknown version', (value: string) => value.replace(/^v1\./, 'v9.')],
    ['a missing part', (value: string) => value.split('.').slice(0, 3).join('.')],
    ['an extra part', (value: string) => `${value}.AAAA`],
    ['a part that is not base64url', (value: string) => value.replace(/\.[^.]+$/, '.***')],
    ['a truncated ciphertext', (value: string) => value.replace(/\.[^.]+$/, '.AAAA')],
    ['plain text', () => 'not sealed at all'],
  ])('refuses %s without echoing the value', async (_, change) => {
    const sealer = sealerWith('k', { k: KEY_A });
    const value = change(await sealed(sealer, 'secret-CANARY')) as SealedSecret;
    const failure = await sealer.unseal(value, CONTEXT).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('The sealed secret cannot be opened');
  });

  it('rotates the master key: new secrets use the active key, older ones still open with a key kept in the keyring', async () => {
    const before = sealerWith('2025', { '2025': KEY_A });
    const old = await sealed(before, 'old secret');
    const after = sealerWith('2026', { '2026': KEY_B, '2025': KEY_A });
    const fresh = await sealed(after, 'new secret');
    expect(fresh.startsWith('v1.2026.')).toBe(true);
    expect(await after.unseal(old, CONTEXT)).toBe('old secret');
    expect(await after.unseal(fresh, CONTEXT)).toBe('new secret');
    expect(after.needsResealing(old)).toBe(true);
    expect(after.needsResealing(fresh)).toBe(false);
  });

  it('cannot open a secret whose key was removed from the keyring', async () => {
    const old = await sealed(sealerWith('2025', { '2025': KEY_A }), 'old secret');
    await expect(sealerWith('2026', { '2026': KEY_B }).unseal(old, CONTEXT)).rejects.toThrow('The sealed secret cannot be opened');
  });

  it('says it can seal', () => {
    expect(sealerWith('k', { k: KEY_A }).available).toBe(true);
  });
});

describe('UnconfiguredSecretSealer (no master key: the installation stores no secret)', () => {
  it('refuses to seal with a typed error and says it cannot', async () => {
    const sealer: SecretSealer = new UnconfiguredSecretSealer();
    expect(sealer.available).toBe(false);
    const result = await sealer.seal('secret', CONTEXT);
    expect(result.isErr() && result.unwrapErr()).toBeInstanceOf(SecretSealingNotConfiguredError);
  });

  it('cannot open anything: a sealed value without a keyring is a fault of the installation', async () => {
    const sealer: SecretSealer = new UnconfiguredSecretSealer();
    await expect(sealer.unseal('v1.k.AAAA.AAAA' as SealedSecret, CONTEXT)).rejects.toThrow('No master key is configured to open sealed secrets');
  });
});

describe('LocalKeyring', () => {
  it.each([
    ['an active key id that is not in the keyring', { activeKeyId: 'b', keys: [{ id: 'a', key: KEY_A }] }],
    ['a key that is not 256 bits', { activeKeyId: 'a', keys: [{ id: 'a', key: randomBytes(16) }] }],
    ['a duplicated id', { activeKeyId: 'a', keys: [{ id: 'a', key: KEY_A }, { id: 'a', key: KEY_B }] }],
    ['an id with a dot (the separator of the sealed format)', { activeKeyId: 'a.b', keys: [{ id: 'a.b', key: KEY_A }] }],
    ['no key at all', { activeKeyId: 'a', keys: [] }],
  ])('refuses %s', (_, config) => {
    expect(() => new LocalKeyring(config)).toThrow('Invalid secret sealing keyring');
  });
});
