import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { EMPTY, finalize } from 'rxjs';
import type { Observable } from 'rxjs';
import type { FieldRequestFile } from '../../application/complete-field-request.js';
import { customerLimitsOf } from '../../domain/attachment.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import { fieldInputOf } from './field-request.http.js';
import type { FieldRequestBody, FieldRequestHttpRequest } from './field-request.http.js';
import { UploadMemoryBudget } from './upload-memory-budget.js';

/** Far above what the page sends (a text has at most 500 characters), so only a body it did not make reaches them. */
const FORM_LIMITS = { fieldNameSize: 100, fieldSize: 4096, fields: 1000, files: 100 };

interface IncomingFile {
  readonly fieldname: string;
  /** PERSONAL DATA: only for the use case. */
  readonly originalname: string;
  readonly stream: Readable;
}
interface KeptFile extends IncomingFile {
  readonly content: FieldRequestFile['content'];
}

/**
 * Keeps the files of a request in memory up to a limit for each and one for all of them. A file past one keeps no bytes and says which limit it passed, and the
 * request goes on: multer's own `fileSize` would refuse the whole form, with every other answer of the customer.
 */
class CappedMemoryStorage {
  private readonly held = new WeakMap<object, number>();

  constructor(private readonly limits: { readonly maxFileBytes: number; readonly maxFieldBytes: number }) {}

  _handleFile(request: object, file: IncomingFile, done: (error: unknown, kept?: Pick<KeptFile, 'content'>) => void): void {
    let chunks: Buffer[] = [];
    let size = 0;
    let passed: 'TOO_LARGE' | 'OVER_TOTAL' | undefined;
    const hold = (bytes: number): number => {
      const total = (this.held.get(request) ?? 0) + bytes;
      this.held.set(request, total);
      return total;
    };
    file.stream.on('data', (chunk: Buffer) => {
      if (passed !== undefined) return; // read to its end, kept nowhere
      size += chunk.length;
      const total = hold(chunk.length);
      passed = size > this.limits.maxFileBytes ? 'TOO_LARGE' : total > this.limits.maxFieldBytes ? 'OVER_TOTAL' : undefined;
      if (passed === undefined) {
        chunks.push(chunk);
        return;
      }
      chunks = [];
      hold(-size);
    });
    file.stream.on('error', (error) => done(error));
    file.stream.on('end', () => done(null, { content: passed ?? Buffer.concat(chunks) }));
  }

  _removeFile(_request: object, _file: object, done: (error: null) => void): void {
    done(null);
  }
}

/**
 * ADR-0145 §6: reads the form of the page of a request, its files included, only once its token was verified: what anybody else sends is never read into memory. A body
 * that cannot be read (cut halfway, or not one the page makes) leaves no `fieldRequestBody`, and the page asks to send it again. So does one there was no room in memory for (ADR-0162 §4), which is not
 * read at all.
 */
@Injectable()
export class FieldRequestBodyInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;

  private readonly maxBytes: number;

  constructor(
    @Inject(attachmentsConfig.KEY) config: ConfigType<typeof attachmentsConfig>,
    @Inject(UploadMemoryBudget) private readonly memory: UploadMemoryBudget,
  ) {
    const limits = customerLimitsOf(config.limits);
    this.maxBytes = limits.maxFieldBytes;
    const Multer = AnyFilesInterceptor({ storage: new CappedMemoryStorage(limits), limits: FORM_LIMITS, defParamCharset: 'utf8' });
    this.multer = new Multer();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<IncomingMessage & FieldRequestHttpRequest & { readonly body?: unknown; readonly files?: readonly KeptFile[] }>();
    if (request.fieldRequestClaims === undefined) return next.handle();
    let body: FieldRequestBody | undefined;
    const hold = await this.memory.read(request, context.switchToHttp().getResponse<ServerResponse>(), this.maxBytes, async () => {
      try {
        await this.multer.intercept(context, { handle: () => EMPTY });
        body = { answers: answersOf(request.body, false), replacements: answersOf(request.body, true), files: filesOf(request.files ?? []) };
      } catch (error) {
        if (!(error instanceof HttpException)) throw error; // not about what was sent
      }
    });
    if (hold === undefined) return next.handle();
    if (body !== undefined) request.fieldRequestBody = body;
    return next.handle().pipe(finalize(() => hold.release()));
  }
}

function answersOf(body: unknown, replaces: boolean): FieldRequestBody['answers'] {
  if (typeof body !== 'object' || body === null) return {};
  const answers: [string, readonly string[]][] = [];
  for (const [name, given] of Object.entries(body)) {
    const input = fieldInputOf(name);
    const texts = (Array.isArray(given) ? given : [given]).filter((text): text is string => typeof text === 'string');
    if (input?.replaces === replaces) answers.push([input.key, texts]);
  }
  return Object.fromEntries(answers);
}

function filesOf(files: readonly KeptFile[]): FieldRequestFile[] {
  return files.flatMap(({ fieldname, originalname, content }) => {
    const input = fieldInputOf(fieldname);
    return input === undefined ? [] : [{ ...input, filename: originalname, content }];
  });
}
