import { Catch, HttpException, Inject, Logger, Optional } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { DomainError } from '../../kernel/domain-error.js';
import { safeErrorCode } from '../safe-error-code.js';
import { buildProblem } from './build-problem.js';
import type { ProblemSource } from './build-problem.js';
import { DomainProblemException, ValidationProblemException } from './problem-exceptions.js';
import { PROBLEM_MEDIA_TYPE } from './problem-media-type.js';
import { PROBLEM_TYPE_BASE_URI } from './problem-type-base-uri.js';
import { TRACE_ID_SOURCE } from './trace-id.js';
import type { TraceIdSource } from './trace-id.js';

/** Seconds a client should wait before retrying a 503 (`Retry-After`). Fixed and small: the outages are transient and per-request retries are cheap. */
export const RETRY_AFTER_SECONDS = '30';

const SERVICE_UNAVAILABLE = 503;
const MIN_ERROR_STATUS = 400;
const MAX_ERROR_STATUS = 599;

/**
 * `Error.stack` starts with `name: message`, and messages of third-party errors can echo values (a Mongo
 * duplicate key carries the offending e-mail). Only the frames are safe to log (observability-logging).
 */
export function stackFrames(exception: unknown): string | undefined {
  if (!(exception instanceof Error) || exception.stack === undefined) return undefined;
  return exception.stack
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n');
}

const errorName = (exception: unknown): string => (exception instanceof Error ? exception.name : typeof exception);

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
    const status = exception.getStatus();
    // A redirect or out-of-range status is a programming mistake: answering it as a problem would break
    // the contract (`status` is 400-599), so it is an unexpected fault.
    if (status < MIN_ERROR_STATUS || status > MAX_ERROR_STATUS) return { kind: 'unknown' };
    const errorCode = exception.errorCode;
    return { kind: 'http', status, ...(errorCode !== undefined && { errorCode }) };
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

    const { problem, level, logCode, droppedProblemField } = buildProblem(classifyException(exception), {
      baseUri: this.baseUri,
      instance,
      ...(traceId !== undefined && { traceId }),
    });

    // Log once, here. Constant message, status and code only; the stack is for 5xx and never in the response.
    const fields = `status=${problem.status}${logCode === undefined ? '' : ` code=${logCode}`}`;
    if (level === 'error') {
      const errorCode = safeErrorCode(exception);
      const classification = `error=${errorName(exception)}${errorCode === undefined ? '' : ` errorCode=${errorCode}`}`;
      this.logger.error(`request_failed ${fields} ${classification}`, stackFrames(exception));
    } else {
      this.logger.warn(`request_failed ${fields}`);
    }
    // A domain error opted into `field`/`reason` members that break the contract: left out of the body; logged by code only, never the member.
    if (droppedProblemField === true) this.logger.warn(`problem_field_dropped code=${logCode ?? 'UNKNOWN'}`);

    const response: unknown = http.getResponse();
    if (httpAdapter.isHeadersSent(response)) {
      // Part of a response is already on the wire: a second write would throw. Close it like Nest's own filter.
      httpAdapter.end(response);
      return;
    }
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_MEDIA_TYPE);
    const headers = exception instanceof DomainProblemException ? exception.headers : {};
    for (const [name, value] of Object.entries(headers)) httpAdapter.setHeader(response, name, value);
    // A 503 means "try again": say when (RFC 9110 delta-seconds) unless the problem already chose a value.
    if (problem.status === SERVICE_UNAVAILABLE && !Object.keys(headers).some((name) => name.toLowerCase() === 'retry-after')) {
      httpAdapter.setHeader(response, 'Retry-After', RETRY_AFTER_SECONDS);
    }
    httpAdapter.reply(response, problem, problem.status);
  }
}
