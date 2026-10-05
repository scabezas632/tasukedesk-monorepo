import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { problemDetailsSchema } from '@tasuke/contracts';

/**
 * Documents the 429 of a route that counts its callers (RFC 6585): a problem like every failure (`application/problem+json`, ADR-0014) that says when to come back with the
 * `Retry-After` header (RFC 9110, whole seconds, at least 1). Sibling of `ApiProblems`, which documents a status and cannot say a header.
 */
export function ApiRateLimited(): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiResponse({
      status: 429,
      description: 'Too Many Requests',
      standardSchema: problemDetailsSchema,
      headers: { 'Retry-After': { description: 'The seconds to wait before trying again (RFC 9110)', schema: { type: 'integer', minimum: 1 } } },
    }),
  );
}
