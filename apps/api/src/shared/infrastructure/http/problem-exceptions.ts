import { HttpException, HttpStatus } from '@nestjs/common';
import type { DomainError } from '../../kernel/domain-error.js';
import type { SchemaIssue } from './validation-problems.js';

/**
 * Carries a domain `Err` to the global filter; the real status comes from the mapping table. `headers` are response
 * headers the problem needs, such as the `WWW-Authenticate` challenge of a 401 (RFC 9110); constants only.
 */
export class DomainProblemException extends HttpException {
  constructor(
    readonly domainError: DomainError,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(domainError.code, HttpStatus.INTERNAL_SERVER_ERROR);
  }
}

/** Thrown by the validation pipe's `exceptionFactory`; rendered as 422 with `errors[]`. */
export class ValidationProblemException extends HttpException {
  constructor(readonly issues: readonly SchemaIssue[]) {
    super('VALIDATION_FAILED', HttpStatus.UNPROCESSABLE_ENTITY);
  }
}
