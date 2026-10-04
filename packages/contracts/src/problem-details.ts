import { z } from 'zod';

/** JSON Pointer in URI-fragment form (RFC 6901 / RFC 9457 example): '#' is the root. */
const POINTER_PATTERN = /^#(\/.*)?$/;

export const fieldProblemSchema = z.object({
  pointer: z.string().regex(POINTER_PATTERN), // '#/profile/color'
  detail: z.string(),
  code: z.string().optional(),
});
export type FieldProblem = z.infer<typeof fieldProblemSchema>;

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
