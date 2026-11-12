import { z } from 'zod';

/** JSON Pointer in URI-fragment form (RFC 6901 / RFC 9457 example): '#' is the root. */
const POINTER_PATTERN = /^#(\/.*)?$/;

export const fieldProblemSchema = z.object({
  pointer: z.string().regex(POINTER_PATTERN), // '#/profile/color'
  detail: z.string(),
  code: z.string().optional(),
});
export type FieldProblem = z.infer<typeof fieldProblemSchema>;

/**
 * Extension members of a field-scoped refusal (a domain error that names the input it refused): the name of the field as the API calls it (a dotted path of
 * names for a nested input, `colors.light.accent`) and, when the error has one, a fixed reason code. Never a value: the patterns only admit identifiers and
 * a SCREAMING_SNAKE_CASE code (golden rule 7).
 */
const problemFieldSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/);
const problemReasonSchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

/** RFC 9457 problem returned as application/problem+json for every 4xx/5xx (ADR-0014). */
export const problemDetailsSchema = z
  .object({
    type: z.string(), // absolute URI or 'about:blank'
    title: z.string(),
    status: z.number().int().min(400).max(599),
    detail: z.string(),
    instance: z.string(), // request path without query string
    code: z.string().optional(), // stable domain error code
    traceId: z.string().optional(),
    field: problemFieldSchema.optional(), // the input a field-scoped domain error names ('timeZone')
    reason: problemReasonSchema.optional(), // its fixed reason code, when the error has one ('INVALID_HOLIDAY')
  })
  .meta({ id: 'ProblemDetails' });
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const validationProblemDetailsSchema = problemDetailsSchema
  .extend({
    code: z.literal('VALIDATION_FAILED'),
    errors: z.array(fieldProblemSchema).min(1),
  })
  .meta({ id: 'ValidationProblemDetails' });
export type ValidationProblemDetails = z.infer<typeof validationProblemDetailsSchema>;
