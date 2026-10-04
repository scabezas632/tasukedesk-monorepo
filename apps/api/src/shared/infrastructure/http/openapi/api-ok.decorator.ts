import { applyDecorators, SerializeOptions } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import type { z } from 'zod';

export interface ApiOkOptions {
  /** HTTP status of the success response. Defaults to 200. */
  readonly status?: 200 | 201 | 202;
  readonly description?: string;
}

/**
 * Declares a success response from a contracts schema (ADR-0013). Responses are never inferred from the
 * return type, so one decorator does both jobs with the same schema: OpenAPI documentation
 * (`standardSchema`, output side) and the runtime response allowlist (`SerializeOptions`).
 */
export function ApiOk(schema: z.ZodType, options: ApiOkOptions = {}): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiResponse({ status: options.status ?? 200, description: options.description ?? 'Success', standardSchema: schema }),
    SerializeOptions({ schema }),
  );
}
