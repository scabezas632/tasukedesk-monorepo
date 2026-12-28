import { Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { publicPageLocaleOf } from '../../kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../kernel/reply-settings.js';
import { describeError } from '../safe-error-code.js';
import { buildProblem } from './build-problem.js';
import { classifyException, stackFrames } from './problem-details.filter.js';
import { DomainProblemException } from './problem-exceptions.js';
import { PUBLIC_PAGE_HEADERS } from './public-page-headers.js';

interface PageResponse {
  readonly headersSent: boolean;
  status(code: number): PageResponse;
  setHeader(name: string, value: string): unknown;
  send(page: string): unknown;
  end(): unknown;
}

/**
 * What keeps a page of a browser from being shown, answered with a page too: in the language of who opens it and without saying why. The bounded exception to `ProblemDetailsFilter` (ADR-0014), only
 * on the routes that a person opens: the status, the `Retry-After` and the line of the log are those of that filter.
 */
export abstract class PageFailureFilter implements ExceptionFilter {
  private readonly logger = new Logger(this.constructor.name);

  protected abstract pageOf(status: number, locale: CustomerLanguage): string;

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
    const locale = publicPageLocaleOf(http.getRequest<{ readonly headers: { readonly 'accept-language'?: string } }>().headers['accept-language']);
    response.status(problem.status).send(this.pageOf(problem.status, locale));
  }
}
