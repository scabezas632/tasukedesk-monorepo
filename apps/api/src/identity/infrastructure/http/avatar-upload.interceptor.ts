import { Injectable, PayloadTooLargeException } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { AVATAR_MAX_UPLOAD_BYTES } from '../../domain/agent-avatar.js';
import { AvatarTooLargeError } from '../../domain/agent-profile.errors.js';

/** The multipart field of an avatar upload (ADR-0102 §8): one file. */
export const AVATAR_UPLOAD_FIELD = 'file';

/** What multer hands the controller for the one file (memory storage). Its name and declared type are ignored: the use case reads the byte signature (§2.2). */
export interface UploadedAvatarPart {
  readonly buffer: Buffer;
}

/**
 * Reads the one file of an avatar upload into memory, stopping at 1 MB (ADR-0102 §2.2) WHILE it streams in: a larger body is cut there and answered 413
 * `AVATAR_TOO_LARGE`, never read to its end. One part only: a second file or any other field is a 400. A request that is not multipart reaches the controller
 * without a file, and the use case refuses it. Runs after the guard, so an unauthenticated body is never read.
 */
@Injectable()
export class AvatarUploadInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;

  constructor() {
    const Multer = FileInterceptor(AVATAR_UPLOAD_FIELD, { limits: { fileSize: AVATAR_MAX_UPLOAD_BYTES, files: 1, fields: 0, parts: 1 } });
    this.multer = new Multer();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return (await this.multer.intercept(context, next)) as Observable<unknown>;
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw new DomainProblemException(new AvatarTooLargeError());
      throw error;
    }
  }
}
