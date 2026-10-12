import { Controller, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { attachmentSchema } from '@tasuke/contracts';
import type { Attachment } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { UploadAttachment } from '../../application/upload-attachment.js';
import { AttachmentUploadInterceptor, UPLOAD_FIELD } from './attachment-upload.interceptor.js';
import type { UploadedFilePart } from './attachment-upload.interceptor.js';

/** The id of a ticket in a path: any text up to a bound; what is not a ticket's id is "not found". */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/**
 * Attachments over HTTP (ADR-0049). An agent uploads a file for a note or a reply they are writing; it waits, pending, until that message links it (its
 * `attachmentIds`), and is deleted a day later otherwise. Agents only; the use case decides who may (the ones who may write a note on the ticket).
 */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class AttachmentsController {
  constructor(private readonly uploadAttachment: UploadAttachment) {}

  /**
   * Uploads one file (`multipart/form-data`, field `file`), at most the per-file limit of the installation (10 MB by default: 413 `ATTACHMENT_TOO_LARGE`).
   * Its type is read from its content and must be on the allowlist and agree with its name (415 `ATTACHMENT_TYPE_NOT_ALLOWED`); executables, scripts,
   * documents with macros, HTML and SVG are always refused. 201 with what the panel shows.
   */
  @Post(':id/attachments')
  @UseInterceptors(AttachmentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [UPLOAD_FIELD], properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The file, with its name' } } },
  })
  @ApiOk(attachmentSchema, { status: 201, description: 'The file was stored, pending until a message links it' })
  @ApiProblems(400, 401, 403, 404, 413, 415, 422, 500)
  async upload(@Param({ schema: ticketPath }) path: TicketPath, @UploadedFile() file: UploadedFilePart | undefined, @CurrentActor() actor: AgentActorRef): Promise<Attachment> {
    const uploaded = orProblem(await this.uploadAttachment.execute({ actor, ticketId: path.id, filename: file?.originalname ?? '', content: file?.buffer }));
    return { id: uploaded.attachmentId, filename: uploaded.filename, contentType: uploaded.contentType, size: uploaded.size, scanStatus: uploaded.scanStatus };
  }
}
