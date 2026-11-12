import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { loginFailureCode, problemOf } from '../problem';

const apiError = (init: ConstructorParameters<typeof TasukeApiError>[0]) => new TasukeApiError(init);

describe('loginFailureCode', () => {
  it.each([
    ['a refused identity', apiError({ status: 401, code: 'AUTHENTICATION_FAILED' }), 'AUTHENTICATION_FAILED'],
    ['the brake', apiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 12 }), 'RATE_LIMITED'],
    ['an unreachable identity provider', apiError({ status: 503, code: 'IDENTITY_PROVIDER_UNAVAILABLE' }), 'IDENTITY_PROVIDER_UNAVAILABLE'],
    ['a code flow whose attempt is spent', apiError({ status: 503, code: 'SIGN_IN_RESTART_REQUIRED' }), 'SIGN_IN_RESTART_REQUIRED'],
    ['an invited identity that is already another agent’s (ADR-0069 §7)', apiError({ status: 409, code: 'IDENTITY_LINKED_TO_ANOTHER_AGENT' }), 'IDENTITY_LINKED_TO_ANOTHER_AGENT'],
    ['a deployment without agent login', apiError({ status: 404, code: 'AUTHENTICATION_NOT_CONFIGURED' }), 'AUTHENTICATION_NOT_CONFIGURED'],
    ['an unknown problem', apiError({ status: 500, code: 'SOMETHING_ELSE' }), 'UNKNOWN'],
    ['an answer without a problem body', apiError({ status: 502 }), 'UNKNOWN'],
    ['an API that cannot be reached', new TasukeNetworkError(new Error('down')), 'API_UNREACHABLE'],
  ])('maps %s', (_label, error, code) => {
    expect(loginFailureCode(error)).toBe(code);
  });

  it('never lets a code the panel has no copy for through', () => {
    expect(loginFailureCode(apiError({ status: 401, code: '<script>' }))).toBe('UNKNOWN');
  });
});

describe('problemOf', () => {
  it('forwards the problem of the API as the data of the error', () => {
    const problem = problemOf(apiError({ status: 403, code: 'INSUFFICIENT_ROLE', type: 't', title: 'Forbidden', detail: 'd', instance: '/v1/x', traceId: 'abc' }));
    expect(problem).toMatchObject({ statusCode: 403, data: { code: 'INSUFFICIENT_ROLE', title: 'Forbidden', traceId: 'abc' } });
  });

  it('keeps the field errors of a validation problem', () => {
    const problem = problemOf(apiError({ status: 422, code: 'VALIDATION_FAILED', errors: [{ pointer: '#/name', detail: 'x', code: 'required' }] }));
    expect(problem?.data.errors).toEqual([{ pointer: '#/name', detail: 'x', code: 'required' }]);
  });

  it('keeps the field and reason a field-scoped refusal names', () => {
    const problem = problemOf(apiError({ status: 422, code: 'INVALID_SLA_SETTINGS', detail: 'd', field: 'calendar', reason: 'INVALID_HOLIDAY' }));
    expect(problem?.data).toMatchObject({ code: 'INVALID_SLA_SETTINGS', field: 'calendar', reason: 'INVALID_HOLIDAY' });
  });

  it('adds no field or reason member to a problem that names none', () => {
    const problem = problemOf(apiError({ status: 403, code: 'INSUFFICIENT_ROLE' }));
    expect(problem?.data).not.toHaveProperty('field');
    expect(problem?.data).not.toHaveProperty('reason');
  });

  it('carries Retry-After for the client', () => {
    expect(problemOf(apiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 9 }))).toMatchObject({ statusCode: 429, headers: { 'retry-after': '9' } });
  });

  it('turns an unreachable API into a 503 with its own code', () => {
    expect(problemOf(new TasukeNetworkError(new Error('down')))).toMatchObject({ statusCode: 503, data: { code: 'API_UNREACHABLE' } });
  });

  it('is undefined for a fault of the BFF itself, which must surface as a 500', () => {
    expect(problemOf(new Error('boom'))).toBeUndefined();
  });
});

describe('problemOf with extension members (ADR-0107 §20, §22)', () => {
  const violation = { theme: 'light', pair: 'edge/surface', ratio: 1.6, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' };

  it('forwards the contrast violations of a widget appearance', () => {
    const problem = problemOf(apiError({ status: 422, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', members: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation] } }));
    expect(problem?.data).toEqual({ code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations: [violation] });
  });

  it('forwards the products an organization change would break', () => {
    const products = [{ productId: 'p-1', productName: 'Billing', violations: [violation] }];
    const problem = problemOf(apiError({ status: 422, code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', members: { products } }));
    expect(problem?.data).toMatchObject({ code: 'WIDGET_APPEARANCE_BREAKS_PRODUCTS', products });
  });

  it('never lets a member override what the SDK already parsed', () => {
    const problem = problemOf(apiError({ status: 403, code: 'INSUFFICIENT_ROLE', members: { code: 'OTHER', field: '/x', errors: 'x', title: 'T' } }));
    expect(problem?.data).toEqual({ code: 'INSUFFICIENT_ROLE' });
  });

  it('forwards only JSON-safe values, and never a stack or a cause', () => {
    const problem = problemOf(
      apiError({
        status: 422,
        code: 'X',
        members: { stack: 'Error: at x', cause: { message: 'internal' }, big: 10n, fn: () => 1, nan: Number.NaN, nested: { ok: [1, 'a', null, true], bad: undefined, inf: Infinity } },
      }),
    );
    expect(problem?.data).toEqual({ code: 'X', nested: { ok: [1, 'a', null, true] } });
  });
});
