import type { SecretSealingNotConfiguredError } from '../domain/secret-sealing.errors.js';
import type { Result } from '../kernel/result.js';

import type { SealedSecret } from '../kernel/sealed-secret.js';

export type { SealedSecret } from '../kernel/sealed-secret.js';

/**
 * Seals and opens recoverable secrets (ADR-0046 §4): a hash cannot do, because the secret is presented to someone else (an identity provider). The `context`
 * names what the secret is and whose (`identity-provider:<id>:client-secret`): a sealed value only opens with the context it was sealed for, so a value copied
 * to another row, or to another purpose, is refused. Opening a value that does not open (tampered, a key no longer in the keyring) THROWS: it is a fault of the
 * installation, never an outcome of a caller.
 */
export interface SecretSealer {
  /** Whether a master key is configured: without one nothing can be sealed. */
  readonly available: boolean;
  seal(plaintext: string, context: string): Promise<Result<SealedSecret, SecretSealingNotConfiguredError>>;
  unseal(sealed: SealedSecret, context: string): Promise<string>;
}
