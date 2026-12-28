import { Catch, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { buildProblem } from '../../../shared/infrastructure/http/build-problem.js';
import { classifyException, stackFrames } from '../../../shared/infrastructure/http/problem-details.filter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { PUBLIC_PAGE_HEADERS } from '../../../shared/infrastructure/http/public-page-headers.js';
import { describeError } from '../../../shared/infrastructure/safe-error-code.js';
import { publicPageLocaleOf } from '../../../shared/kernel/public-page-locale.js';
import type { StatusPageRequest } from './status-page.guards.js';
import { renderFailedStatusPage } from './status-page.js';

interface PageResponse {
  readonly headersSent: boolean;
  status(code: number): PageResponse;
  setHeader(name: string, value: string): unknown;
  send(page: string): unknown;
  end(): unknown;
}

/**
 * ADR-0173 §8: people open these pages just when something fails, so what keeps one from being shown is answered with a page too, in their language and without saying why. The bounded
 * exception to `ProblemDetailsFilter` (ADR-0014), on the controller of these pages only: the status, the `Retry-After` and the line of the log are those of that filter.
 */
@Catch()
export class StatusPageFailureFilter implements ExceptionFilter {
  private readonly logger = new Logger(StatusPageFailureFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const { problem, level, logCode } = buildProblem(classifyException(exception), { baseUri: '', instance: '' });
    if (level === 'error') this.logger.error(`request_failed status=${problem.status} ${describeError(exception)}`, stackFrames(exception));
    else this.logger.warn(`request_failed status=${problem.status} code=${logCode ?? 'UNKNOWN'}`);

    const http = host.switchToHttp();
    const response = http.getResponse<PageResponse>();
    if (response.headersSent) {
      response.end();
      return;
    }
    const headers = { ...PUBLIC_PAGE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', ...(exception instanceof DomainProblemException && exception.headers) };
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    response.status(problem.status).send(renderFailedStatusPage(publicPageLocaleOf(http.getRequest<StatusPageRequest>().headers['accept-language'])));
  }
}
