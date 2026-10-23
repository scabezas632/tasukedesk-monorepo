import { Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { buildProblem } from '../../../shared/infrastructure/http/build-problem.js';
import { PROBLEM_MEDIA_TYPE } from '../../../shared/infrastructure/http/problem-media-type.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import { streamZendeskImportReportCsv, streamZendeskImportReportJson } from '../import/zendesk-import.report.js';
import type { ZendeskImportReportPages } from '../import/zendesk-import.report.js';

interface StreamedResponse {
  readonly destroyed: boolean;
  readonly headersSent: boolean;
  readonly req?: { readonly originalUrl?: string; readonly url?: string };
  destroy(error?: Error): unknown;
  removeHeader(name: string): unknown;
  setHeader(name: string, value: string): unknown;
  statusCode: number;
  end(body: string): unknown;
}

/** The head of the report is held back until the first page is read too: a fault on that page comes before anything is sent, and is answered as an error. */
async function* withFirstPage(lines: AsyncGenerator<string>): AsyncGenerator<string> {
  const head = await lines.next();
  if (head.done === true) return;
  const first = await lines.next();
  yield first.done === true ? head.value : head.value + first.value;
  yield* lines;
}

/**
 * The report of a run as a download (ADR-0079 §5), streamed a page at a time. A fault before anything was sent (the first page could not be read) is answered
 * as a generic 500 problem (RFC 9457) without the download headers. A fault while it streams (the store went away after the first chunk) destroys the response
 * instead of ending it: Nest's default ends a response whose headers were sent, which a client reads as a complete report, and answers one whose headers were
 * not sent with the error's message. Logged once with the run id and the class of the fault, never its message (golden rule 7).
 */
export function zendeskImportReportFile(source: ZendeskImportReportPages, format: 'json' | 'csv', logger: Pick<AppLogger, 'warn'>): StreamableFile {
  const lines = format === 'csv' ? streamZendeskImportReportCsv(source) : streamZendeskImportReportJson(source);
  return new StreamableFile(Readable.from(withFirstPage(lines)))
    .setErrorLogger(() => undefined) // logged by the handler below, without the message
    .setErrorHandler((error, response) => {
      logger.warn('zendesk_import_report_aborted', { runId: source.run.id, reason: classifyError(error).name });
      const res = response as unknown as StreamedResponse;
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const instance = (res.req?.originalUrl ?? res.req?.url ?? '/').split('?')[0] ?? '/'; // no query string: it may carry PII
      const { problem } = buildProblem({ kind: 'unknown' }, { baseUri: '', instance });
      for (const name of ['Content-Disposition', 'Content-Length', 'Content-Type']) res.removeHeader(name);
      res.statusCode = 500;
      res.setHeader('Content-Type', PROBLEM_MEDIA_TYPE);
      res.end(JSON.stringify(problem));
    });
}
