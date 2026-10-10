import type { SignInAttempt, SignInAttemptStore } from '../../src/identity/application/ports/oidc-sign-in.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

/** Same contract as the Mongo store: consumed once, and an expired attempt is nobody's. */
export class InMemorySignInAttemptStore implements SignInAttemptStore {
  readonly attempts = new Map<string, SignInAttempt>();

  save(attempt: SignInAttempt): Promise<void> {
    if (this.attempts.has(attempt.stateHash)) return Promise.reject(new Error('duplicate state'));
    this.attempts.set(attempt.stateHash, attempt);
    return Promise.resolve();
  }

  consume(stateHash: string, now: Date): Promise<Option<SignInAttempt>> {
    const attempt = this.attempts.get(stateHash);
    this.attempts.delete(stateHash);
    return Promise.resolve(attempt === undefined || attempt.expiresAt <= now ? None : Some(attempt));
  }
}
