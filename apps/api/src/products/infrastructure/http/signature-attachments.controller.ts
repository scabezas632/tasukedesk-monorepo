import { Readable } from 'node:stream';
import { Controller, Delete, Get, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { signatureAttachmentListSchema, signatureAttachmentSchema } from '@tasuke/contracts';
import type { SignatureAttachment, SignatureAttachmentList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AttachmentUploadInterceptor, UPLOAD_FIELD } from '../../../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import type { UploadedFilePart } from '../../../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import { contentDisposition } from '../../../ticketing/infrastructure/http/content-disposition.js';
import { AddSignatureAttachment, ListSignatureAttachments, OpenSignatureAttachment, RemoveSignatureAttachment } from '../../application/signature-attachments.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

const filePath = productPath.extend({ attachmentId: z.string().min(1).max(100) });
type FilePath = z.infer<typeof filePath>;
/** `inline` asks to show the image (the preview of the panel, a reply's signature); anything else is a download. STRICT: nothing else rides along. */
const downloadQuery = z.strictObject({ disposition: z.enum(['attachment', 'inline']).optional() });
type DownloadQuery = z.infer<typeof downloadQuery>;

/** The part of the platform's response a download writes its headers to; the body is the stream. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/**
 * The files of a product's signature over HTTP (ADR-0087 §5): an adapter that turns a request into a command with an identified actor (golden rule 3) and an `Err` into
 * a problem. Agents only (a Tasuke access token). Who may do what is the use cases' (golden rule 9): the PRODUCT_ADMIN uploads, lists and removes; every agent with a
 * role in the product reads the bytes (ADR-0038).
 */
@Controller({ path: 'products/:productId/reply-settings/signature-attachments', version: '1' })
@UseGuards(AgentAuthGuard)
export class SignatureAttachmentsController {
  constructor(
    private readonly addSignatureAttachment: AddSignatureAttachment,
    private readonly listSignatureAttachments: ListSignatureAttachments,
    private readonly removeSignatureAttachment: RemoveSignatureAttachment,
    private readonly openSignatureAttachment: OpenSignatureAttachment,
  ) {}

  /** ADR-0087 §5: the files of the signature, in the order they were added, for its PRODUCT_ADMIN. */
  @Get()
  @ApiOk(signatureAttachmentListSchema)
  @ApiProblems(401, 403, 404, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<SignatureAttachmentList> {
    const files = orProblem(await this.listSignatureAttachments.execute({ actor, productId: path.productId }));
    return { items: files.map((file) => ({ id: file.attachmentId, fileName: file.filename, size: file.size, scanStatus: file.scanStatus })) };
  }

  /**
   * ADR-0087 §5, assumption A6: one more file of the signature (`multipart/form-data`, field `file`), by its PRODUCT_ADMIN: only a raster image a browser draws, read
   * from the content (415 `ATTACHMENT_TYPE_NOT_ALLOWED`), at most 1 MiB (413 `ATTACHMENT_TOO_LARGE`) and 3 files (422 `TOO_MANY_ATTACHMENTS`); one the scanner holds
   * back is refused (409 `ATTACHMENT_NOT_AVAILABLE`), and 503 `ATTACHMENT_SCAN_UNAVAILABLE` says that a configured antivirus cannot answer (retry). The template then shows it as `![alt](attachment:<id>)`.
   */
  @Post()
  @UseInterceptors(AttachmentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [UPLOAD_FIELD], properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The image, with its name' } } },
  })
  @ApiOk(signatureAttachmentSchema, { status: 201, description: 'The file belongs to the signature' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500, 503)
  async add(@Param({ schema: productPath }) path: ProductPath, @UploadedFile() file: UploadedFilePart | undefined, @CurrentActor() actor: AgentActorRef): Promise<SignatureAttachment> {
    const uploaded = orProblem(await this.addSignatureAttachment.execute({ actor, productId: path.productId, filename: file?.originalname ?? '', content: file?.buffer }));
    return { id: uploaded.attachmentId, fileName: uploaded.filename, size: uploaded.size, scanStatus: uploaded.scanStatus };
  }

  /**
   * ADR-0087 §5: the bytes of one file of the signature, for every agent with a role in the product, also one the signature has since dropped (stored replies show it).
   * Served like a ticket's file (ADR-0049 §4): streamed, `Content-Disposition: attachment` (`inline` for an image asked for with `disposition=inline`), `nosniff`,
   * `CSP: sandbox` and `Cache-Control: private, no-store`. 404 `ATTACHMENT_NOT_FOUND` for a file that is not the product's, 410 `ATTACHMENT_EXPIRED` for one
   * its retention purged (ADR-0072 §8).
   */
  @Get(':attachmentId')
  @ApiResponse({ status: 200, description: 'The bytes of the file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 409, 410, 422, 500)
  async download(@Param({ schema: filePath }) path: FilePath, @Query({ schema: downloadQuery }) query: DownloadQuery, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    const file = orProblem(await this.openSignatureAttachment.execute({ actor, productId: path.productId, attachmentId: path.attachmentId }));
    const inline = query.disposition === 'inline' && file.inlinable;
    response.setHeader('Content-Type', inline ? file.contentType : 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', file.filename));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Readable.from(file.content));
  }

  /**
   * ADR-0087 §5: the signature stops having one of its files, by its PRODUCT_ADMIN. Only detached: its bytes stay for the replies that show it. A file the signature still
   * shows is 422 `INVALID_REPLY_SETTINGS` (`ATTACHMENT_IN_USE`); one it does not have, 404 `ATTACHMENT_NOT_FOUND`.
   */
  @Delete(':attachmentId')
  @ApiNoContent({ description: 'The file is no longer the signature\'s' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: filePath }) path: FilePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeSignatureAttachment.execute({ actor, productId: path.productId, attachmentId: path.attachmentId }));
  }
}
