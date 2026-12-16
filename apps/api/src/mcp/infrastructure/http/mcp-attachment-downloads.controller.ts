import { Readable } from 'node:stream';
import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { contentDisposition } from '../../../ticketing/infrastructure/http/content-disposition.js';
import { DownloadMcpAttachment } from '../../application/download-mcp-attachment.js';

/** The part of the platform's response the download writes its headers to; the body is the stream. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/**
 * ADR-0157 §5: `GET /v1/mcp/attachment-downloads/:token`, the single-use link `get_attachment` hands out. PUBLIC on purpose: no guard, because the token in the path is the
 * whole credential (the AI client fetches it with `curl`, with no session), and `DownloadMcpAttachment` checks everything else. Out of the OpenAPI document: the SDK never
 * calls it. Every refusal before the file is the same 404 Problem, with no detail; 409 and 410 are what the panel's download says too.
 *
 * The token is a secret in a URL, so this controller never logs, and the route is never recorded by its path: the metrics use the route template (`:token`), the
 * Problem filter logs only the status and the code. The headers are those of the panel's download, `Referrer-Policy: no-referrer` more: the answer is always an attachment, always
 * `application/octet-stream`, never shown by a browser.
 */
@ApiExcludeController()
@Controller({ path: 'mcp/attachment-downloads', version: '1' })
export class McpAttachmentDownloadsController {
  constructor(private readonly downloads: DownloadMcpAttachment) {}

  @Get(':token')
  async download(@Param('token') token: string, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    const file = orProblem(await this.downloads.execute(token));
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', contentDisposition('attachment', file.filename));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    return new StreamableFile(Readable.from(file.content));
  }
}
