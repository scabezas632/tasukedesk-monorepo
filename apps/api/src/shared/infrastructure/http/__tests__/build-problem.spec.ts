import { describe, expect, it } from 'vitest';
import { ConcurrencyError, DomainError } from '../../../kernel/domain-error.js';
import { buildProblem } from '../build-problem.js';
import type { ProblemContext } from '../build-problem.js';

const ctx: ProblemContext = { baseUri: 'https://desk.example.com/problems', instance: '/v1/tickets/t-1' };

describe('buildProblem', () => {
  describe('domain errors', () => {
    it('maps a mapped domain error to its status, title and kebab-case type', () => {
      const { problem, level, logCode } = buildProblem(
        { kind: 'domain', error: new ConcurrencyError('Ticket', 't-1') },
        ctx,
      );
      expect(problem).toEqual({
        type: 'https://desk.example.com/problems/concurrent-modification',
        title: 'Concurrent modification',
        status: 409,
        detail: 'Ticket t-1 was modified concurrently',
        instance: '/v1/tickets/t-1',
        code: 'CONCURRENT_MODIFICATION',
      });
      expect(level).toBe('warn');
      expect(logCode).toBe('CONCURRENT_MODIFICATION');
    });

    it('answers a generic 500 for a domain error missing from the table', () => {
      class UnmappedError extends DomainError {
        readonly code = 'UNMAPPED_FOR_TEST';
      }
      const { problem, level } = buildProblem({ kind: 'domain', error: new UnmappedError('secret') }, ctx);
      expect(problem).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'An unexpected error occurred',
        instance: '/v1/tickets/t-1',
      });
      expect(level).toBe('error');
    });
  });

  describe('validation failures', () => {
    it('answers 422 VALIDATION_FAILED with pointers and no echoed input', () => {
      const { problem, level } = buildProblem(
        {
          kind: 'validation',
          issues: [
            { message: 'validation.required', path: ['profile', 'color'], code: 'invalid_type' },
            { message: 'validation.root' },
          ],
        },
        ctx,
      );
      expect(problem).toEqual({
        type: 'https://desk.example.com/problems/validation-failed',
        title: 'Validation failed',
        status: 422,
        detail: 'The request is not valid',
        instance: '/v1/tickets/t-1',
        code: 'VALIDATION_FAILED',
        errors: [
          { pointer: '#/profile/color', detail: 'validation.required', code: 'invalid_type' },
          { pointer: '#', detail: 'validation.root' },
        ],
      });
      expect(level).toBe('warn');
    });
  });

  describe('HTTP errors', () => {
    it('uses about:blank and the reason phrase when there is no code', () => {
      const { problem, level } = buildProblem({ kind: 'http', status: 404 }, ctx);
      expect(problem).toEqual({
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        detail: 'Not Found.',
        instance: '/v1/tickets/t-1',
      });
      expect(level).toBe('warn');
    });

    it('uses the errorCode as code and builds a typed URI', () => {
      const { problem, logCode } = buildProblem(
        { kind: 'http', status: 401, errorCode: 'AUTHENTICATION_REQUIRED' },
        ctx,
      );
      expect(problem).toMatchObject({
        type: 'https://desk.example.com/problems/authentication-required',
        title: 'Unauthorized',
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
      });
      expect(logCode).toBe('AUTHENTICATION_REQUIRED');
    });

    it('never exposes details of a 5xx HTTP exception', () => {
      const { problem, level } = buildProblem({ kind: 'http', status: 503, errorCode: 'DB_DOWN' }, ctx);
      expect(problem.detail).toBe('An unexpected error occurred');
      expect(problem.status).toBe(503);
      expect(problem).not.toHaveProperty('code');
      expect(level).toBe('error');
    });
  });

  it('answers a generic 500 for anything unknown', () => {
    const { problem, level } = buildProblem({ kind: 'unknown' }, ctx);
    expect(problem).toMatchObject({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
    expect(problem.detail).toBe('An unexpected error occurred');
    expect(level).toBe('error');
  });

  describe('trace id', () => {
    it('is included only when available', () => {
      expect(buildProblem({ kind: 'unknown' }, ctx).problem).not.toHaveProperty('traceId');
      const withTrace = buildProblem({ kind: 'unknown' }, { ...ctx, traceId: '4bf92f3577b34da6a3ce929d0e0e4736' });
      expect(withTrace.problem.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    });
  });
});
