import { Catch, HttpException, Inject, Logger, Optional } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { DomainError } from '../../kernel/domain-error.js';
import { buildProblem } from './build-problem.js';
import type { ProblemSource } from './build-problem.js';
import { DomainProblemException, ValidationProblemException } from './problem-exceptions.js';
import { PROBLEM_TYPE_BASE_URI } from './problem-type-base-uri.js';
import { TRACE_ID_SOURCE } from './trace-id.js';
import type { TraceIdSource } from './trace-id.js';

const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Errors raised by Express middleware (body-parser) carry a 4xx `status` but are not HttpExceptions. */
function clientErrorStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) return undefined;
  const { status, statusCode } = exception as { status?: unknown; statusCode?: unknown };
  const value = typeof statusCode === 'number' ? statusCode : status;
  return typeof value === 'number' && value >= 400 && value < 500 ? value : undefined;
}

/** Order matters: see errors-and-results (domain, mistaken DomainError, validation, HTTP, unknown). */
export function classifyException(exception: unknown): ProblemSource {
  if (exception instanceof DomainProblemException) return { kind: 'domain', error: exception.domainError };
  if (exception instanceof DomainError) return { kind: 'domain', error: exception };
  if (exception instanceof ValidationProblemException) return { kind: 'validation', issues: exception.issues };
  if (exception instanceof HttpException) {
    const errorCode = exception.errorCode;
    return { kind: 'http', status: exception.getStatus(), ...(errorCode !== undefined && { errorCode }) };
  }
  const status = clientErrorStatus(exception);
  return status === undefined ? { kind: 'unknown' } : { kind: 'http', status };
}

/** The only writer of error bodies: every 4xx/5xx is `application/problem+json` (ADR-0014). */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(
    // The adapter host keeps the filter platform-agnostic (no Express types).
    private readonly httpAdapterHost: HttpAdapterHost,
    @Inject(PROBLEM_TYPE_BASE_URI) private readonly baseUri: string,
    @Optional() @Inject(TRACE_ID_SOURCE) private readonly traceIdSource?: TraceIdSource,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const http = host.switchToHttp();
    const url = String(httpAdapter.getRequestUrl(http.getRequest()));
    const instance = url.split('?')[0] ?? '/'; // no query string: it may carry PII
    const traceId = this.traceIdSource?.();

    const { problem, level, logCode } = buildProblem(classifyException(exception), {
      baseUri: this.baseUri,
      instance,
      ...(traceId !== undefined && { traceId }),
    });

    // Log once, here. Constant message, status and code only; the stack is for 5xx and never in the response.
    const fields = `status=${problem.status}${logCode === undefined ? '' : ` code=${logCode}`}`;
    if (level === 'error') {
      this.logger.error(`request_failed ${fields}`, exception instanceof Error ? exception.stack : undefined);
    } else {
      this.logger.warn(`request_failed ${fields}`);
    }

    const response: unknown = http.getResponse();
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_CONTENT_TYPE);
    httpAdapter.reply(response, problem, problem.status);
  }
}
