import type { SealedSecret, SecretSealer } from '../../src/shared/application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../src/shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';

/**
 * A `SecretSealer` for use case tests: a sealed value is readable (`sealed(<context>)<plaintext>`), so a test can say what was sealed for which context, and it opens only
 * with that context. `available: false` plays an installation without a master key.
 */
export class FakeSecretSealer implements SecretSealer {
  readonly sealedContexts: string[] = [];

  constructor(readonly available = true) {}

  async seal(plaintext: string, context: string): Promise<Result<SealedSecret, SecretSealingNotConfiguredError>> {
    if (!this.available) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.sealedContexts.push(context);
    return Promise.resolve(Ok(`sealed(${context})${plaintext}` as SealedSecret));
  }

  async unseal(sealed: SealedSecret, context: string): Promise<string> {
    const prefix = `sealed(${context})`;
    if (!sealed.startsWith(prefix)) return Promise.reject(new Error('The sealed secret cannot be opened'));
    return Promise.resolve(sealed.slice(prefix.length));
  }
}
