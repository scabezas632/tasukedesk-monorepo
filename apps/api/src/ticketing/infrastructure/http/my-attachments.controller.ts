import { Controller, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { attachmentSchema } from '@tasuke/contracts';
import type { Attachment } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { UploadCustomerAttachment } from '../../application/upload-customer-attachment.js';
import { AttachmentUploadInterceptor, UPLOAD_FIELD } from './attachment-upload.interceptor.js';
import type { UploadedFilePart } from './attachment-upload.interceptor.js';

/**
 * A customer's uploads over HTTP (ADR-0111 §1), under `/v1/me` like the other routes of a customer about themselves. An adapter like the others (golden rule
 * 3): only a customer gets in (`ContactAuthGuard`: the token their product signed, its `product-key` and the origins of ADR-0044), so an agent's token, an API
 * key and no credentials are all a 401; who may upload is the use case's.
 */
@Controller({ path: 'me/attachments', version: '1' })
export class MyAttachmentsController {
  constructor(private readonly uploadCustomerAttachment: UploadCustomerAttachment) {}

  /**
   * Uploads one file (`multipart/form-data`, field `file`) for the new ticket or the reply the customer is writing: it waits, pending, until that message links it
   * (`attachmentIds` of `POST /v1/tickets` or `POST /v1/tickets/{id}/messages`), and is deleted a day later otherwise. The same rules as an agent's upload: at
   * most the per-file limit (413 `ATTACHMENT_TOO_LARGE`, the read stops there), a type read from its content, on the allowlist and agreeing with its name (415
   * `ATTACHMENT_TYPE_NOT_ALLOWED`). 429 `RATE_LIMITED` with `Retry-After` past the uploads of a contact in a window; 422 `TOO_MANY_ATTACHMENTS` while the
   * contact has the most pending uploads; 422 `ATTACHMENT_REJECTED` for a file the antivirus refused; 503 `ATTACHMENT_SCAN_UNAVAILABLE` when a configured
   * antivirus cannot answer (retry). 201 with what the widget shows.
   */
  @Post()
  @UseGuards(ContactAuthGuard)
  @UseInterceptors(AttachmentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [UPLOAD_FIELD], properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The file, with its name' } } },
  })
  @ApiOk(attachmentSchema, { status: 201, description: 'The file was stored, pending until a message of the customer links it' })
  @ApiProblems(400, 401, 403, 413, 415, 422, 500, 503) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044)
  @ApiRateLimited()
  async upload(@UploadedFile() file: UploadedFilePart | undefined, @CurrentContact() actor: ContactActor): Promise<Attachment> {
    const result = await this.uploadCustomerAttachment.execute({ actor, filename: file?.originalname ?? '', content: file?.buffer });
    if (result.isErr()) {
      const error = result.unwrapErr();
      if (error instanceof RateLimitedError) throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
    }
    const uploaded = orProblem(result);
    return { id: uploaded.attachmentId, filename: uploaded.filename, contentType: uploaded.contentType, size: uploaded.size, scanStatus: uploaded.scanStatus, expiredAt: null };
  }
}
