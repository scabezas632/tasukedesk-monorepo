import { describe, expect, it } from 'vitest';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { Err, Ok } from '../../../kernel/result.js';
import { orProblem } from '../or-problem.js';
import { DomainProblemException } from '../problem-exceptions.js';

describe('orProblem', () => {
  it('returns the value of an Ok', () => {
    expect(orProblem(Ok({ id: 't-1' }))).toEqual({ id: 't-1' });
  });

  it('throws a DomainProblemException carrying the domain error of an Err', () => {
    const error = new ConcurrencyError('Ticket', 't-1');
    try {
      orProblem(Err(error));
      expect.unreachable('orProblem must throw on Err');
    } catch (thrown) {
      expect(thrown).toBeInstanceOf(DomainProblemException);
      expect((thrown as DomainProblemException).domainError).toBe(error);
    }
  });
});
