import { Controller, Get, Inject, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { attachmentSchema, customerAttachmentRulesSchema } from '@tasuke/contracts';
import type { Attachment, CustomerAttachmentRules } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { UploadCustomerAttachment } from '../../application/upload-customer-attachment.js';
import { customerLimitsOf } from '../../domain/attachment.js';
import { ATTACHMENT_EXTENSIONS, DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import { CustomerAttachmentUploadInterceptor, UPLOAD_FIELD } from './attachment-upload.interceptor.js';
import type { UploadedFilePart } from './attachment-upload.interceptor.js';

/**
 * A customer's uploads over HTTP (ADR-0111 §1), under `/v1/me` like the other routes of a customer about themselves. An adapter like the others (golden rule
 * 3): only a customer gets in (`ContactAuthGuard`: the token their product signed, its `product-key` and the origins of ADR-0044), so an agent's token, an API
 * key and no credentials are all a 401; who may upload is the use case's.
 */
@Controller({ path: 'me/attachments', version: '1' })
export class MyAttachmentsController {
  constructor(
    private readonly uploadCustomerAttachment: UploadCustomerAttachment,
    @Inject(attachmentsConfig.KEY) private readonly config: ConfigType<typeof attachmentsConfig>,
  ) {}

  /**
   * The limits and file types of the installation for what a customer sends (ADR-0162 §3), which the widget checks before it uploads. A help only: the upload and
   * the message that carries it decide.
   */
  @Get('rules')
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerAttachmentRulesSchema, { description: 'What the files of a message of the customer may be' })
  @ApiProblems(401, 403, 500, 503) // 403: ORIGIN_NOT_ALLOWED (ADR-0044)
  rules(): CustomerAttachmentRules {
    const limits = customerLimitsOf(this.config.limits);
    return {
      maxFileBytes: limits.maxFileBytes,
      maxFilesPerMessage: limits.maxFilesPerMessage,
      maxMessageBytes: limits.maxInboundMessageBytes,
      extensions: [...DEFAULT_ATTACHMENT_TYPES, ...this.config.extraTypes].flatMap((type) => [...ATTACHMENT_EXTENSIONS[type]]),
    };
  }

  /**
   * Uploads one file (`multipart/form-data`, field `file`) for the new ticket or the reply the customer is writing: it waits, pending, until that message links it
   * (`attachmentIds` of `POST /v1/tickets` or `POST /v1/tickets/{id}/messages`), and is deleted a day later otherwise. The same rules as an agent's upload: at
   * most the per-file limit for customers (413 `ATTACHMENT_TOO_LARGE`, the read stops there), a type read from its content, on the allowlist and agreeing with its name (415
   * `ATTACHMENT_TYPE_NOT_ALLOWED`). 429 `RATE_LIMITED` with `Retry-After` past the uploads of a contact in a window; 422 `TOO_MANY_ATTACHMENTS` while the
   * contact has the most pending uploads; 422 `ATTACHMENT_REJECTED` for a file the antivirus refused; 503 `ATTACHMENT_UPLOADS_BUSY` with `Retry-After` while
   * other uploads take the memory of the API (ADR-0162 §4). 201 with what the widget shows: `scanStatus` is `PENDING` when a configured antivirus did not
   * answer, and the file may be sent all the same (ADR-0194).
   */
  @Post()
  @UseGuards(ContactAuthGuard)
  @UseInterceptors(CustomerAttachmentUploadInterceptor)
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
