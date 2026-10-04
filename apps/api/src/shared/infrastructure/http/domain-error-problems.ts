import { ConcurrencyError } from '../../kernel/domain-error.js';
import type { DomainError } from '../../kernel/domain-error.js';

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

/**
 * DomainError class to HTTP status and stable English title (ADR-0014). Add one row per error class;
 * `domain-error-problems.spec.ts` fails when a DomainError subclass has no row.
 */
export const DOMAIN_ERROR_PROBLEMS = [
  [ConcurrencyError, 409, 'Concurrent modification'],
] as const satisfies ReadonlyArray<readonly [DomainErrorClass, number, string]>;

export function problemRowFor(error: DomainError): { status: number; title: string } | undefined {
  const row = DOMAIN_ERROR_PROBLEMS.find(([errorClass]) => error instanceof errorClass);
  return row === undefined ? undefined : { status: row[1], title: row[2] };
}
