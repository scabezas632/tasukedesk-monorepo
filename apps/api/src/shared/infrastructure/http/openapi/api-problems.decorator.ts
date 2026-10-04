import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { STATUS_CODES } from 'node:http';

/**
 * Documents 4xx/5xx responses with the shared Problem Details schemas (ADR-0013, ADR-0014); 422 uses the
 * validation variant. Sibling of `ApiOk`. The `application/problem+json` media type is applied to the
 * whole document by `createOpenApiDocument`, because `@nestjs/swagger` 12 emits `application/json` for
 * a native Standard Schema response and cannot override it per response.
 */
export function ApiProblems(...statuses: readonly number[]): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: STATUS_CODES[status] ?? 'Error',
        standardSchema: status === 422 ? validationProblemDetailsSchema : problemDetailsSchema,
      }),
    ),
  );
}
