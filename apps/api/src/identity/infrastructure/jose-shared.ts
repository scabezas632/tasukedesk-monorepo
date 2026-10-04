import { createPrivateKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

// The classification of jose errors is shared infrastructure (the customer tokens of the contacts context need it too).
export { CLOCK_TOLERANCE_SECONDS, credentialFailureReason } from '../../shared/infrastructure/jose/jose-errors.js';

/** The Ed25519 private key a PEM holds, or `undefined` for anything else (RSA, garbage). Never echoes the input. */
export function ed25519PrivateKeyOf(pem: string): KeyObject | undefined {
  try {
    const key = createPrivateKey(pem);
    return key.asymmetricKeyType === 'ed25519' ? key : undefined;
  } catch {
    return undefined;
  }
}
