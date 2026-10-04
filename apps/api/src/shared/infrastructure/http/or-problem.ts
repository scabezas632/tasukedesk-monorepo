import type { DomainError } from '../../kernel/domain-error.js';
import type { Result } from '../../kernel/result.js';
import { DomainProblemException } from './problem-exceptions.js';

/**
 * The single Result-to-HTTP conversion point: controllers call it, never `throw` per endpoint.
 * `Result<T, ReplyToCustomerError>` is accepted where `Result<T, DomainError>` is expected.
 */
export function orProblem<T>(result: Result<T, DomainError>): T {
  if (result.isErr()) throw new DomainProblemException(result.unwrapErr());
  return result.unwrap();
}
