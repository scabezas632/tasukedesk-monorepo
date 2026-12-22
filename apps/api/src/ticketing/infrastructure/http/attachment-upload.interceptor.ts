import type { IncomingMessage, ServerResponse } from 'node:http';
import { Inject, Injectable, PayloadTooLargeException } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { finalize } from 'rxjs';
import type { Observable } from 'rxjs';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { customerLimitsOf } from '../../domain/attachment.js';
import { AttachmentTooLargeError, AttachmentUploadsBusyError } from '../../domain/ticketing.errors.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import { UploadMemoryBudget, uploadSizeOf } from './upload-memory-budget.js';

/** The multipart field of an upload: one file. */
export const UPLOAD_FIELD = 'file';

/** What multer hands the controller for the one file of the request (memory storage). */
export interface UploadedFilePart {
  /** As the browser sent it, decoded as UTF-8. PERSONAL DATA: only for the use case. */
  readonly originalname: string;
  readonly buffer: Buffer;
}

/**
 * Reads the one file of a multipart upload (ADR-0049 §1-2) into memory, stopping at the per-file limit of the installation WHILE it streams in: a body over it is
 * cut there and answered 413 `ATTACHMENT_TOO_LARGE`, never read to its end. One part only (the file): a second file or any other field is a 400. Names are read
 * as UTF-8 (`Cotización.pdf`). A request that is not multipart reaches the controller without a file, and the use case says so after its own checks.
 */
@Injectable()
export class AttachmentUploadInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;

  constructor(@Inject(attachmentsConfig.KEY) config: ConfigType<typeof attachmentsConfig>) {
    const Multer = FileInterceptor(UPLOAD_FIELD, { limits: { fileSize: config.limits.maxFileBytes, files: 1, fields: 0, parts: 1 }, defParamCharset: 'utf8' });
    this.multer = new Multer();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return (await this.multer.intercept(context, next)) as Observable<unknown>;
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw new DomainProblemException(new AttachmentTooLargeError('FILE'));
      throw error;
    }
  }
}

/** When a client refused for lack of room may try again, in seconds. */
const BUSY_RETRY_SECONDS = 10;

/**
 * The same reading for a customer's upload, which stops at the limit of what a customer sends (ADR-0162 §1) and starts only when there is room in memory for it
 * (§4): 503 `ATTACHMENT_UPLOADS_BUSY` with `Retry-After` when there is none in time. The room is held until the file is stored or refused.
 */
@Injectable()
export class CustomerAttachmentUploadInterceptor extends AttachmentUploadInterceptor {
  private readonly maxFileBytes: number;

  constructor(
    @Inject(attachmentsConfig.KEY) config: ConfigType<typeof attachmentsConfig>,
    @Inject(UploadMemoryBudget) private readonly memory: UploadMemoryBudget,
  ) {
    const limits = customerLimitsOf(config.limits);
    super({ ...config, limits });
    this.maxFileBytes = limits.maxFileBytes;
  }

  override async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const size = uploadSizeOf(http.getRequest<IncomingMessage>().headers['content-length'], this.maxFileBytes);
    const hold = await this.memory.reserve(size, http.getResponse<ServerResponse>());
    if (hold === undefined) throw new DomainProblemException(new AttachmentUploadsBusyError(), { 'Retry-After': String(BUSY_RETRY_SECONDS) });
    try {
      return (await super.intercept(context, next)).pipe(finalize(() => hold.release()));
    } catch (error) {
      hold.release();
      throw error;
    }
  }
}
