import { Injectable, PayloadTooLargeException } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { WIDGET_LOGO_MAX_UPLOAD_BYTES } from '../../application/ports/widget-logos.js';
import { WidgetLogoTooLargeError } from '../../domain/product.errors.js';

/** The multipart field of a logo upload (ADR-0107 §21): one file. */
export const WIDGET_LOGO_UPLOAD_FIELD = 'file';

/** What multer hands the controller for the one file (memory storage). Its name and declared type are ignored: the normalizer reads the byte signature. */
export interface UploadedWidgetLogoPart {
  readonly buffer: Buffer;
}

/**
 * Reads the one file of a logo upload into memory, stopping at 256 KB (ADR-0107 §21) WHILE it streams in, as the avatar upload does (ADR-0102 §2.2): a larger body
 * is cut there and answered 413 `WIDGET_LOGO_TOO_LARGE`, never read to its end. One part only: a second file or any other field is a 400. A request that is not
 * multipart reaches the controller without a file, and the use case refuses it. Runs after the guard, so an unauthenticated body is never read.
 */
@Injectable()
export class WidgetLogoUploadInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;

  constructor() {
    const Multer = FileInterceptor(WIDGET_LOGO_UPLOAD_FIELD, { limits: { fileSize: WIDGET_LOGO_MAX_UPLOAD_BYTES, files: 1, fields: 0, parts: 1 } });
    this.multer = new Multer();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return (await this.multer.intercept(context, next)) as Observable<unknown>;
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw new DomainProblemException(new WidgetLogoTooLargeError());
      throw error;
    }
  }
}

/** The bytes of the upload, or none (an empty array the use case refuses as `INVALID_WIDGET_LOGO_IMAGE`). */
export const uploadedLogoBytes = (file: UploadedWidgetLogoPart | undefined): Uint8Array => (file === undefined ? new Uint8Array(0) : new Uint8Array(file.buffer));
