import { Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import { streamZendeskImportReportCsv, streamZendeskImportReportJson } from '../import/zendesk-import.report.js';
import type { ZendeskImportReportPages } from '../import/zendesk-import.report.js';

interface Destroyable {
  readonly destroyed: boolean;
  destroy(error?: Error): unknown;
}

/**
 * The report of a run as a download (ADR-0079 §5), streamed a page at a time. A fault while it streams (the store went away after the first chunk) destroys
 * the response instead of ending it: Nest's default ends a response whose headers were sent, which a client reads as a complete report, and answers one whose
 * headers were not sent with the error's message. Logged once with the run id and the class of the fault, never its message (golden rule 7).
 */
export function zendeskImportReportFile(source: ZendeskImportReportPages, format: 'json' | 'csv', logger: Pick<AppLogger, 'warn'>): StreamableFile {
  const lines = format === 'csv' ? streamZendeskImportReportCsv(source) : streamZendeskImportReportJson(source);
  return new StreamableFile(Readable.from(lines))
    .setErrorLogger(() => undefined) // logged by the handler below, without the message
    .setErrorHandler((error, response) => {
      logger.warn('zendesk_import_report_aborted', { runId: source.run.id, reason: classifyError(error).name });
      const res = response as unknown as Destroyable;
      if (!res.destroyed) res.destroy();
    });
}
