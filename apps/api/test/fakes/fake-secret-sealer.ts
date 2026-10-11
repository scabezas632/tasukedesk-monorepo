import type { SealedSecret, SecretSealer } from '../../src/shared/application/secret-sealer.js';
import { SecretSealingNotConfiguredError } from '../../src/shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';

/**
 * A `SecretSealer` for use case tests: a sealed value is readable (`sealed(<context>)<plaintext>`), so a test can say what was sealed for which context, and it opens only
 * with that context. `available: false` plays an installation without a master key. `randomized: true` plays the real sealer, whose every sealing differs (a random
 * nonce): `sealed(<context>)~<n>~<plaintext>`.
 */
export class FakeSecretSealer implements SecretSealer {
  readonly sealedContexts: string[] = [];

  private sealings = 0;

  constructor(
    readonly available = true,
    private readonly randomized = false,
  ) {}

  async seal(plaintext: string, context: string): Promise<Result<SealedSecret, SecretSealingNotConfiguredError>> {
    if (!this.available) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.sealedContexts.push(context);
    this.sealings += 1;
    const nonce = this.randomized ? `~${this.sealings}~` : '';
    return Promise.resolve(Ok(`sealed(${context})${nonce}${plaintext}` as SealedSecret));
  }

  async unseal(sealed: SealedSecret, context: string): Promise<string> {
    const prefix = `sealed(${context})`;
    if (!sealed.startsWith(prefix)) return Promise.reject(new Error('The sealed secret cannot be opened'));
    return Promise.resolve(sealed.slice(prefix.length).replace(/^~\d+~/, ''));
  }
}
