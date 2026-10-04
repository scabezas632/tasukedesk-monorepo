import { expect } from 'vitest';
import type { DomainError } from '../../src/shared/kernel/domain-error.js';
import type { Result } from '../../src/shared/kernel/result.js';

/** Asserts `isOk()` first, then unwraps (errors-and-results, oxide-patterns.md). */
export function expectOk<T>(result: Result<T, unknown>): T {
  expect(result.isOk()).toBe(true);
  return result.unwrap();
}

/** Asserts `isErr()` and the error class. */
export function expectErr<E extends DomainError>(
  result: Result<unknown, DomainError>,
  type: abstract new (...args: never[]) => E,
): E {
  expect(result.isErr()).toBe(true);
  const error = result.unwrapErr();
  expect(error).toBeInstanceOf(type);
  return error as E;
}
