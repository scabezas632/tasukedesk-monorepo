import { customFieldsProblemSchema, problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { z } from 'zod';

/**
 * ADR-0118 §3: a 422 of a route that takes custom field values is a validation problem of the request, another domain problem, or a `CustomFieldsProblem`
 * (`CUSTOM_FIELD_NOT_AVAILABLE`, `CUSTOM_FIELD_INVALID`) that names each refused key in `customFieldErrors`, for `@ApiResponse`.
 */
export const CUSTOM_FIELDS_422 = { status: 422, description: 'Unprocessable Content', standardSchema: z.union([validationProblemDetailsSchema, problemDetailsSchema, customFieldsProblemSchema]) } as const;
