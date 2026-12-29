import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

export type TranscribeOperation = 'StartTranscriptionJob' | 'GetTranscriptionJob' | 'DeleteTranscriptionJob';

const startRequest = z.object({ TranscriptionJobName: z.string(), LanguageCode: z.string(), MediaFormat: z.string(), Media: z.object({ MediaFileUri: z.string() }), Subtitles: z.object({ Formats: z.array(z.string()) }) }).loose();
type StartRequest = z.infer<typeof startRequest>;

interface Job {
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  failure?: string;
  subtitles?: string;
}

/**
 * Amazon Transcribe in the test process: the three operations of its jobs that the API uses, over its real protocol, so that the client, its serialization, its signing and its errors are the
 * real ones. It answers what AWS documents: a job that repeats a name is a `ConflictException`, one that is still going cannot be deleted, and without speech there is no file of subtitles.
 *
 * - `refuse`: what each operation fails with, while it is there.
 */
export class FakeTranscribeServer {
  private server: Server | undefined;
  private readonly jobs = new Map<string, Job>();
  readonly started: StartRequest[] = [];
  readonly refuse = new Map<TranscribeOperation, { readonly status: number; readonly code: string }>();
  /** The status the file of subtitles is served with. */
  fileStatus = 200;

  async start(): Promise<string> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch(() => this.answer(response, 500, { __type: 'InternalFailureException' }));
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return this.address();
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server === undefined ? resolve() : this.server.close(() => resolve())));
  }

  names(): string[] {
    return [...this.jobs.keys()];
  }

  /** Ends every job: with this file of subtitles, or without one when nobody speaks. */
  complete(subtitles?: string): void {
    for (const job of this.jobs.values()) Object.assign(job, { status: 'COMPLETED', ...(subtitles === undefined ? {} : { subtitles }) });
  }

  fail(failure: string): void {
    for (const job of this.jobs.values()) Object.assign(job, { status: 'FAILED', failure });
  }

  private address(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const file = /^\/subtitles\/([\w.-]+)\.vtt$/.exec(request.url ?? '')?.[1];
    if (request.method === 'GET' && file !== undefined) {
      response.writeHead(this.fileStatus, { 'content-type': 'text/vtt' }).end(this.jobs.get(file)?.subtitles);
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const operation = String(request.headers['x-amz-target']).replace(/^Transcribe\./, '') as TranscribeOperation;
    const refusal = this.refuse.get(operation);
    if (request.headers.authorization === undefined) return this.answer(response, 400, { __type: 'MissingAuthenticationTokenException' });
    if (refusal !== undefined) return this.answer(response, refusal.status, { __type: refusal.code, Message: 'refused' });
    this.run(operation, JSON.parse(Buffer.concat(chunks).toString('utf8')), response);
  }

  private run(operation: TranscribeOperation, body: unknown, response: ServerResponse): void {
    const { TranscriptionJobName: name } = z.object({ TranscriptionJobName: z.string() }).loose().parse(body);
    const job = this.jobs.get(name);
    if (operation === 'StartTranscriptionJob') {
      if (job !== undefined) return this.answer(response, 400, { __type: 'ConflictException' });
      this.started.push(startRequest.parse(body));
      this.jobs.set(name, { status: 'IN_PROGRESS' });
      return this.answer(response, 200, { TranscriptionJob: { TranscriptionJobName: name, TranscriptionJobStatus: 'IN_PROGRESS' } });
    }
    if (operation === 'DeleteTranscriptionJob') {
      if (job === undefined || job.status === 'IN_PROGRESS') return this.answer(response, 400, { __type: 'BadRequestException' });
      this.jobs.delete(name);
      return this.answer(response, 200, {});
    }
    if (job === undefined) return this.answer(response, 400, { __type: 'NotFoundException' });
    const { status, failure, subtitles } = job;
    const files = subtitles === undefined ? {} : { SubtitleFileUris: [`${this.address()}/subtitles/${name}.vtt`] };
    this.answer(response, 200, { TranscriptionJob: { TranscriptionJobName: name, TranscriptionJobStatus: status, ...(failure === undefined ? {} : { FailureReason: failure }), Subtitles: { Formats: ['vtt'], ...files } } });
  }

  private answer(response: ServerResponse, status: number, body: object): void {
    response.writeHead(status, { 'content-type': 'application/x-amz-json-1.1' }).end(JSON.stringify(body));
  }
}
