import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { describeError } from '../../../shared/infrastructure/safe-error-code.js';

/** An RFC 6749 §5.2 / RFC 7009 §2.2.1 error body: what OAuth clients read (never a Problem, ADR-0103 §4). */
export interface OAuthErrorBody {
  readonly error: string;
  readonly error_description?: string;
}

/** Raised by the OAuth controllers: the status, the body and any header the answer needs (`Retry-After`, `WWW-Authenticate`). */
export class OAuthHttpException extends Error {
  constructor(
    readonly status: number,
    readonly body: OAuthErrorBody,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(`OAuth error ${body.error}`);
  }
}

interface OAuthResponse {
  status(code: number): OAuthResponse;
  setHeader(name: string, value: string): unknown;
  json(body: unknown): unknown;
  headersSent?: boolean;
  end(): unknown;
}

/**
 * ADR-0103 §4: the bounded exception to `ProblemDetailsFilter` (ADR-0014). Scoped with `@UseFilters` to the OAuth token and revocation controllers only: their
 * clients read RFC 6749 errors, never Problem Details. Every answer is `application/json` with `Cache-Control: no-store` and `Pragma: no-cache` (RFC 6749 §5.1).
 * An unexpected fault is `server_error` (500), logged by its name and code only: never the request, which carries codes and tokens (§10).
 */
@Catch()
export class OAuthErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('McpOAuth');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<OAuthResponse>();
    const { status, body, headers } = this.answerOf(exception);
    if (response.headersSent === true) {
      response.end();
      return;
    }
    response.status(status);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    response.json(body);
  }

  private answerOf(exception: unknown): { status: number; body: OAuthErrorBody; headers: Readonly<Record<string, string>> } {
    if (exception instanceof OAuthHttpException) return { status: exception.status, body: exception.body, headers: exception.headers };
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      // A refusal of the framework before the controller decided (a body too large, a malformed form): the client sent a bad request.
      const status = exception.getStatus();
      const kept: readonly number[] = [HttpStatus.NOT_FOUND, HttpStatus.METHOD_NOT_ALLOWED, HttpStatus.PAYLOAD_TOO_LARGE];
      return { status: kept.includes(status) ? status : HttpStatus.BAD_REQUEST, body: { error: 'invalid_request' }, headers: {} };
    }
    this.logger.error(`oauth_request_failed ${describeError(exception)}`);
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, body: { error: 'server_error' }, headers: {} };
  }
}
