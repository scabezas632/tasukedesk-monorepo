import { Readable } from 'node:stream';
import { Controller, Get, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { attachmentSchema } from '@tasuke/contracts';
import type { Attachment } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { OpenAttachment } from '../../application/open-attachment.js';
import { UploadAttachment } from '../../application/upload-attachment.js';
import { contentDisposition } from './content-disposition.js';
import { ContactOrAgentGuard, TicketActor } from './intake-guards.js';
import { AttachmentUploadInterceptor, UPLOAD_FIELD } from './attachment-upload.interceptor.js';
import type { UploadedFilePart } from './attachment-upload.interceptor.js';

/** The id of a ticket in a path: any text up to a bound; what is not a ticket's id is "not found". */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;
/** The ids of a ticket and of one of its files in a path, bounded the same way. */
const attachmentPath = z.object({ id: z.string().min(1).max(100), attachmentId: z.string().min(1).max(100) });
type AttachmentPath = z.infer<typeof attachmentPath>;
/** `inline` asks to show a raster image (the preview of the panel); anything else, and any other file, is a download. STRICT: nothing else rides along. */
const downloadQuery = z.strictObject({ disposition: z.enum(['attachment', 'inline']).optional() });
type DownloadQuery = z.infer<typeof downloadQuery>;

/** The part of the platform's response a download writes its headers to; the body is the stream. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/**
 * Attachments over HTTP (ADR-0049). An agent uploads a file for a note or a reply they are writing; it waits, pending, until that message links it (its
 * `attachmentIds`), and is deleted a day later otherwise. Uploads are the agents'; downloads are for whoever may read the message, agent or customer (ADR-0049
 * §4), always through here: never a public or presigned URL. The use cases decide who may.
 */
@Controller({ path: 'tickets', version: '1' })
export class AttachmentsController {
  constructor(
    private readonly uploadAttachment: UploadAttachment,
    private readonly openAttachment: OpenAttachment,
  ) {}

  /**
   * Uploads one file (`multipart/form-data`, field `file`), at most the per-file limit of the installation (10 MB by default: 413 `ATTACHMENT_TOO_LARGE`).
   * Its type is read from its content and must be on the allowlist and agree with its name (415 `ATTACHMENT_TYPE_NOT_ALLOWED`); executables, scripts,
   * documents with macros, HTML and SVG are always refused. 503 `ATTACHMENT_SCAN_UNAVAILABLE` when a configured antivirus cannot answer (retry). 201 with what the
   * panel shows.
   */
  @Post(':id/attachments')
  @UseGuards(AgentAuthGuard)
  @UseInterceptors(AttachmentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [UPLOAD_FIELD], properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The file, with its name' } } },
  })
  @ApiOk(attachmentSchema, { status: 201, description: 'The file was stored, pending until a message links it' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500, 503) // 409: TICKET_NOT_MODIFIABLE, its data are frozen (ADR-0191 §5)
  async upload(@Param({ schema: ticketPath }) path: TicketPath, @UploadedFile() file: UploadedFilePart | undefined, @CurrentActor() actor: AgentActorRef): Promise<Attachment> {
    const uploaded = orProblem(await this.uploadAttachment.execute({ actor, ticketId: path.id, filename: file?.originalname ?? '', content: file?.buffer }));
    return { id: uploaded.attachmentId, filename: uploaded.filename, contentType: uploaded.contentType, size: uploaded.size, scanStatus: uploaded.scanStatus, expiredAt: null };
  }

  /**
   * Downloads a file (ADR-0049 §4) for whoever may read its message: an agent who sees the ticket (a Tasuke access token), or the customer who owns it (their
   * product's token and `product-key`), who gets only the files of PUBLIC messages and of SENT replies. Anybody else gets 404. Streamed, with headers that keep it
   * from running in a browser: `Content-Disposition: attachment` (`inline` only for a raster image asked for with `disposition=inline`), `nosniff`, `CSP: sandbox`
   * and `Cache-Control: private, no-store`. A download is `application/octet-stream`; a preview carries the image's type. 409 while the scanner holds it back.
   * 410 once its retention ran out (ADR-0072 §8), for whoever may read its message only: a Problem without the name and without `Content-Disposition`.
   */
  @Get(':id/attachments/:attachmentId')
  @UseGuards(ContactOrAgentGuard)
  @ApiResponse({ status: 200, description: 'The bytes of the file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 409, 410, 422, 500, 503) // 403: ORIGIN_NOT_ALLOWED for a customer's page of another origin (ADR-0044); 503: their key set cannot be fetched
  async download(
    @Param({ schema: attachmentPath }) path: AttachmentPath,
    @Query({ schema: downloadQuery }) query: DownloadQuery,
    @TicketActor() actor: ActorRef,
    @Res({ passthrough: true }) response: HeaderSink,
  ): Promise<StreamableFile> {
    const file = orProblem(await this.openAttachment.execute({ actor, ticketId: path.id, attachmentId: path.attachmentId }));
    const inline = query.disposition === 'inline' && file.inlinable;
    response.setHeader('Content-Type', inline ? file.contentType : 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', file.filename));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Readable.from(file.content));
  }
}
