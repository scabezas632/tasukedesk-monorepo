import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type S3Operation = 'PUT' | 'GET' | 'DELETE';

interface StoredObject {
  readonly body: Buffer;
  readonly contentType: string | undefined;
}

export interface RecordedPut {
  readonly key: string;
  readonly contentType: string | undefined;
  readonly encryption: { readonly algorithm: string | undefined; readonly kmsKeyId: string | undefined };
}

/**
 * An S3-compatible server in the test process (path-style `/<bucket>/<key>`): enough of PutObject, GetObject and DeleteObject for the real AWS SDK to talk to
 * it, signed requests only, with the answers of S3 for what the tests need (XML errors, `NoSuchKey`, `AccessDenied`). Not a fake of the SDK: the client, its
 * serialization, its signing and its error parsing are the real ones.
 *
 * - `denyListing`: a missing object answers 403 `AccessDenied`, as S3 does for a role without `s3:ListBucket` (SP-10).
 * - `deny`: the operations the role may not run (403 `AccessDenied`), for the readiness probe.
 */
export class FakeS3Server {
  private server: Server | undefined;
  private readonly objects = new Map<string, StoredObject>();
  readonly puts: RecordedPut[] = [];
  readonly deny = new Set<S3Operation>();
  denyListing = false;

  async start(): Promise<string> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch(() => this.error(response, 500, 'InternalError'));
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (server === undefined) return;
    await new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))));
  }

  reset(): void {
    this.objects.clear();
    this.puts.length = 0;
    this.deny.clear();
    this.denyListing = false;
  }

  /** `bucket/key` of every object kept. */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readBody(request);
    if (!(request.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256 ')) return this.error(response, 403, 'AccessDenied');
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://s3.local').pathname).replace(/^\//, '');
    const method = request.method as S3Operation;
    if (this.deny.has(method)) return this.error(response, 403, 'AccessDenied');
    switch (method) {
      case 'PUT': {
        const declared = request.headers['x-amz-checksum-sha256'];
        if (typeof declared === 'string' && declared !== createHash('sha256').update(body).digest('base64')) return this.error(response, 400, 'BadDigest');
        const contentType = request.headers['content-type'];
        this.objects.set(path, { body, contentType });
        const header = (name: string): string | undefined => {
          const value = request.headers[name];
          return typeof value === 'string' ? value : undefined;
        };
        this.puts.push({ key: path, contentType, encryption: { algorithm: header('x-amz-server-side-encryption'), kmsKeyId: header('x-amz-server-side-encryption-aws-kms-key-id') } });
        response.writeHead(200, { ETag: `"${createHash('md5').update(body).digest('hex')}"` }).end();
        return;
      }
      case 'GET': {
        const found = this.objects.get(path);
        if (found === undefined) return this.denyListing ? this.error(response, 403, 'AccessDenied') : this.error(response, 404, 'NoSuchKey');
        response.writeHead(200, { 'Content-Length': String(found.body.length), 'Content-Type': found.contentType ?? 'application/octet-stream' }).end(found.body);
        return;
      }
      case 'DELETE':
        this.objects.delete(path);
        response.writeHead(204).end();
        return;
      default:
        return this.error(response, 405, 'MethodNotAllowed');
    }
  }

  private error(response: ServerResponse, status: number, code: string): void {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message><RequestId>fake</RequestId></Error>`;
    response.writeHead(status, { 'Content-Type': 'application/xml' }).end(xml);
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts);
}
