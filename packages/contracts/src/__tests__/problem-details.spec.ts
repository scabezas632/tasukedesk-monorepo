import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  fieldProblemSchema,
  problemDetailsSchema,
  validationProblemDetailsSchema,
} from '../index.js';

const validProblem = {
  type: 'https://desk.example.com/problems/reply-not-allowed',
  title: 'Reply not allowed',
  status: 403,
  detail: 'The actor cannot reply to this ticket',
  instance: '/v1/tickets/123/replies',
  code: 'REPLY_NOT_ALLOWED',
  traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
};

const validValidationProblem = {
  type: 'https://desk.example.com/problems/validation-failed',
  title: 'Validation failed',
  status: 422,
  detail: 'The request is not valid',
  instance: '/v1/tickets',
  code: 'VALIDATION_FAILED',
  errors: [{ pointer: '#/profile/color', detail: 'Invalid value', code: 'invalid_value' }],
};

describe('problemDetailsSchema', () => {
  it('accepts a full problem with extension members', () => {
    expect(problemDetailsSchema.parse(validProblem)).toEqual(validProblem);
  });

  it('accepts a generic problem without code and traceId', () => {
    const generic = {
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Not Found.',
      instance: '/v1/nope',
    };
    expect(problemDetailsSchema.parse(generic)).toEqual(generic);
  });

  it('accepts the field and reason members of a field-scoped refusal', () => {
    const scoped = { ...validProblem, code: 'INVALID_SLA_SETTINGS', field: 'calendar', reason: 'INVALID_HOLIDAY' };
    expect(problemDetailsSchema.parse(scoped)).toEqual(scoped);
  });

  it('accepts a field without a reason', () => {
    const scoped = { ...validProblem, code: 'INVALID_PRODUCT_DATA', field: 'timeZone' };
    expect(problemDetailsSchema.parse(scoped)).toEqual(scoped);
  });

  it('accepts a dotted path of names as the field (a nested input: ADR-0107 `colors.light.accent`)', () => {
    const scoped = { ...validProblem, code: 'INVALID_WIDGET_APPEARANCE', field: 'colors.light.accent', reason: 'INVALID_COLOR' };
    expect(problemDetailsSchema.parse(scoped)).toEqual(scoped);
  });

  it.each([
    ['a field that is not a name', { ...validProblem, field: 'time zone' }],
    ['a field with an empty segment', { ...validProblem, field: 'colors..accent' }],
    ['a field that starts with a dot', { ...validProblem, field: '.colors' }],
    ['a field that ends with a dot', { ...validProblem, field: 'colors.' }],
    ['a segment that is not a name', { ...validProblem, field: 'colors.1st' }],
    ['a field that looks like a value', { ...validProblem, field: 'ana@example.com' }],
    ['an empty field', { ...validProblem, field: '' }],
    ['a reason that is not a code', { ...validProblem, field: 'calendar', reason: 'Invalid holiday' }],
    ['a missing title', { ...validProblem, title: undefined }],
    ['a missing instance', { ...validProblem, instance: undefined }],
    ['a non-integer status', { ...validProblem, status: 403.5 }],
    ['a success status', { ...validProblem, status: 200 }],
    ['a status above 599', { ...validProblem, status: 600 }],
    ['a non-string code', { ...validProblem, code: 42 }],
  ])('rejects %s', (_, input) => {
    expect(problemDetailsSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(problemDetailsSchema)?.id).toBe('ProblemDetails');
  });
});

describe('fieldProblemSchema', () => {
  it.each(['#', '#/name', '#/profile/color', '#/items/0/sku', '#/a~1b'])(
    'accepts the pointer %s',
    (pointer) => {
      expect(fieldProblemSchema.safeParse({ pointer, detail: 'x' }).success).toBe(true);
    },
  );

  it.each(['', 'name', '/name', 'profile.color', '#name'])('rejects the pointer "%s"', (pointer) => {
    expect(fieldProblemSchema.safeParse({ pointer, detail: 'x' }).success).toBe(false);
  });
});

describe('validationProblemDetailsSchema', () => {
  it('accepts a validation problem with field errors', () => {
    expect(validationProblemDetailsSchema.parse(validValidationProblem)).toEqual(
      validValidationProblem,
    );
  });

  it.each([
    ['a different code', { ...validValidationProblem, code: 'OTHER' }],
    ['a missing code', { ...validValidationProblem, code: undefined }],
    ['a missing errors list', { ...validValidationProblem, errors: undefined }],
    ['an empty errors list', { ...validValidationProblem, errors: [] }],
    [
      'an error pointer without the leading #',
      { ...validValidationProblem, errors: [{ pointer: 'profile/color', detail: 'x' }] },
    ],
  ])('rejects %s', (_, input) => {
    expect(validationProblemDetailsSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(validationProblemDetailsSchema)?.id).toBe(
      'ValidationProblemDetails',
    );
  });
});
