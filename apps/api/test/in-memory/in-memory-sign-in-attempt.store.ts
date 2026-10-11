import type { SignInAttempt, SignInAttemptStore } from '../../src/identity/application/ports/oidc-sign-in.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';

/** Same contract as the Mongo store: consumed once, and an expired attempt is nobody's. */
export class InMemorySignInAttemptStore implements SignInAttemptStore {
  readonly attempts = new Map<string, SignInAttempt>();

  save(attempt: SignInAttempt): Promise<Result<void, ConcurrencyError>> {
    if (this.attempts.has(attempt.stateHash)) return Promise.resolve(Err(new ConcurrencyError('SignInAttempt', attempt.stateHash)));
    this.attempts.set(attempt.stateHash, attempt);
    return Promise.resolve(Ok(undefined));
  }

  consume(stateHash: string, now: Date): Promise<Option<SignInAttempt>> {
    const attempt = this.attempts.get(stateHash);
    this.attempts.delete(stateHash);
    return Promise.resolve(attempt === undefined || attempt.expiresAt <= now ? None : Some(attempt));
  }
}
