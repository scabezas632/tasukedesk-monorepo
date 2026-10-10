import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EnvelopeSecretSealer, UnconfiguredSecretSealer } from '../envelope-secret-sealer.js';
import { createSecretSealer } from '../secret-sealing.module.js';

describe('createSecretSealer', () => {
  it('seals with the envelope of the configured keyring', async () => {
    const sealer = createSecretSealer({ keyring: { activeKeyId: 'a', keys: [{ id: 'a', key: randomBytes(32) }] } });
    expect(sealer).toBeInstanceOf(EnvelopeSecretSealer);
    const sealed = await sealer.seal('x', 'context');
    expect(sealed.isOk() && (await sealer.unseal(sealed.unwrap(), 'context'))).toBe('x');
  });

  it('refuses to seal without a master key, so an installation without one boots as before', () => {
    expect(createSecretSealer({ keyring: undefined })).toBeInstanceOf(UnconfiguredSecretSealer);
  });
});
