import type { H3Event } from 'h3';
import type { ZodType } from 'zod';
import { validationProblem } from './schemas';

/** Checks the shape of what the browser sent. A malformed request is a 422 VALIDATION_FAILED that points at fields and never repeats the values (`schemas.ts`). */
export function parseShape<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw createError(validationProblem(result.error));
}

/** The answer of a route whose API call has no body (204). */
export function noContent(event: H3Event): null {
  setResponseStatus(event, 204);
  return null;
}
