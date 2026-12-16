import { Readable } from 'node:stream';
import { Logger, StreamableFile } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { problemRowFor } from '../../../../shared/infrastructure/http/domain-error-problems.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError } from '../../../../ticketing/domain/ticketing.errors.js';
import type { DownloadMcpAttachment, DownloadMcpAttachmentError, McpAttachmentFile } from '../../../application/download-mcp-attachment.js';
import { McpAttachmentDownloadsController } from '../mcp-attachment-downloads.controller.js';

const SECRET_TOKEN = `tsd_00000000-0000-7000-8000-0000000000aa.${'s'.repeat(43)}`;

const file = (filename = 'error log.txt'): McpAttachmentFile => ({ filename, contentType: 'text/plain; charset=utf-8', size: 5, content: Readable.from([Buffer.from('hello')]) });

function controllerAnswering(outcome: Result<McpAttachmentFile, DownloadMcpAttachmentError>) {
  const asked: string[] = [];
  const download = { execute: (token: string) => { asked.push(token); return Promise.resolve(outcome); } } as unknown as DownloadMcpAttachment;
  const headers: Record<string, string> = {};
  const response = { setHeader: (name: string, value: string) => (headers[name] = value) };
  return { controller: new McpAttachmentDownloadsController(download), headers, response, asked };
}

let logs: MockInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const).map((level) => vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const thrownBy = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the route answered a file');
};

describe('McpAttachmentDownloadsController (ADR-0157 §4, §5)', () => {
  it('streams the file with the headers of the panel download and no referrer', async () => {
    const { controller, headers, response, asked } = controllerAnswering(Ok(file()));
    const body = await controller.download(SECRET_TOKEN, response);
    expect(body).toBeInstanceOf(StreamableFile);
    expect(asked).toEqual([SECRET_TOKEN]);
    expect(headers).toEqual({
      'Content-Type': 'application/octet-stream',
      'Content-Length': '5',
      'Content-Disposition': `attachment; filename="error log.txt"; filename*=UTF-8''error%20log.txt`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
  });

  it('keeps a hostile file name out of the header', async () => {
    const { controller, headers, response } = controllerAnswering(Ok(file('a"\r\nX-Evil: 1.txt')));
    await controller.download(SECRET_TOKEN, response);
    expect(headers['Content-Disposition']).not.toMatch(/[\r\n]/);
    expect(headers['Content-Disposition']).toMatch(/^attachment; filename="a_{3}X-Evil: 1\.txt"/);
  });

  it.each([
    ['not found', new AttachmentNotFoundError(), 404],
    ['held back by the scanner', new AttachmentNotAvailableError(), 409],
    ['past its retention', new AttachmentExpiredError(), 410],
  ])('answers a refusal as the Problem of the panel: %s', async (_label, error, status) => {
    const { controller, headers, response } = controllerAnswering(Err(error));
    const thrown = await thrownBy(controller.download(SECRET_TOKEN, response));
    expect(thrown).toBeInstanceOf(DomainProblemException);
    expect((thrown as DomainProblemException).domainError).toBe(error);
    expect(problemRowFor(error)?.status).toBe(status);
    expect(headers['Content-Disposition']).toBeUndefined();
  });

  it('never logs the token', async () => {
    const ok = controllerAnswering(Ok(file()));
    await ok.controller.download(SECRET_TOKEN, ok.response);
    const refused = controllerAnswering(Err(new AttachmentNotFoundError()));
    await thrownBy(refused.controller.download(SECRET_TOKEN, refused.response));
    for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain('s'.repeat(43));
  });
});
