import { DomainError } from '../kernel/domain-error.js';

/** The installation has no master key (`SECRET_SEALING_KEYS`): it cannot keep a recoverable secret, so whatever needs one is refused (ADR-0046 §4). */
export class SecretSealingNotConfiguredError extends DomainError {
  readonly code = 'SECRET_SEALING_NOT_CONFIGURED';
  constructor() {
    super('This installation has no master key to store secrets: configure SECRET_SEALING_KEYS');
  }
}
