import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32 } from 'node:zlib';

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

/** An object that goes up in parts: nobody reads it until it is completed. */
interface Upload {
  readonly put: RecordedPut;
  readonly parts: Map<number, Buffer>;
}

/**
 * An S3-compatible server in the test process (path-style `/<bucket>/<key>`): enough of PutObject, GetObject and DeleteObject for the real AWS SDK to talk to
 * it, signed requests only, with the answers of S3 for what the tests need (XML errors, `NoSuchKey`, `AccessDenied`). Not a fake of the SDK: the client, its
 * serialization, its signing and its error parsing are the real ones.
 *
 * An object may go up in parts, as `S3AttachmentStore` sends a long one: `parts` are the ones it took. S3 refuses one under 5 MB that is not the last, and this does not.
 *
 * A temporary address (ADR-0170 §1) is checked for real, by what S3 documents and not by the code that signs it: the signature over the method, the key, the
 * query and every signed header, its expiry, a checksum it carries and `If-None-Match`. `secret` is the key of whoever signs it, and `now` the clock of S3.
 *
 * - `denyListing`: a missing object answers 403 `AccessDenied`, as S3 does for a role without `s3:ListBucket` (SP-10).
 * - `deny`: the operations the role may not run (403 `AccessDenied`), for the readiness probe.
 * - `origins` and `methods`: the pages the CORS rule of the bucket lets in, and what it lets them do.
 */
export class FakeS3Server {
  private server: Server | undefined;
  private readonly objects = new Map<string, StoredObject>();
  private readonly uploads = new Map<string, Upload>();
  readonly parts: { readonly part: number; readonly size: number }[] = [];
  readonly puts: RecordedPut[] = [];
  readonly deny = new Set<S3Operation>();
  readonly origins = new Set<string>();
  readonly methods = new Set<string>(['GET', 'PUT']);
  denyListing = false;
  private readonly options: { readonly secret?: string; readonly now?: () => Date };

  constructor(options: { readonly secret?: string; readonly now?: () => Date } = {}) {
    this.options = options; // not a parameter property: node runs this file as it is for the browser tests
  }

  async start(port = 0): Promise<string> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch(() => this.error(response, 500, 'InternalError'));
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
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
    this.uploads.clear();
    this.parts.length = 0;
    this.deny.clear();
    this.origins.clear();
    this.methods.add('GET').add('PUT');
    this.denyListing = false;
  }

  /** `bucket/key` of every object kept. */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  /** How many uploads in parts nobody completed nor aborted. */
  unfinished(): number {
    return this.uploads.size;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readBody(request);
    const url = new URL(request.url ?? '/', 'http://s3.local');
    if (url.pathname === '/_fake/health') return void response.writeHead(204).end();
    const origin = headerOf(request, 'origin');
    const wanted = request.method === 'OPTIONS' ? headerOf(request, 'access-control-request-method') : request.method;
    const allowed = origin !== undefined && this.origins.has(origin) && this.methods.has(wanted ?? '');
    if (allowed) response.setHeader('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      if (!allowed) return this.error(response, 403, 'AccessForbidden');
      response.writeHead(200, { 'Access-Control-Allow-Methods': [...this.methods].join(', '), 'Access-Control-Allow-Headers': headerOf(request, 'access-control-request-headers') ?? '' }).end();
      return;
    }
    const refusal = url.searchParams.has('X-Amz-Signature') ? this.addressRefusal(request, url, body) : (request.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256 ') ? undefined : ([403, 'AccessDenied'] as const);
    if (refusal !== undefined) return this.error(response, ...refusal);
    const path = decodeURIComponent(url.pathname).replace(/^\//, '');
    const method = request.method as S3Operation;
    if (this.deny.has(method)) return this.error(response, 403, 'AccessDenied');
    if (url.searchParams.has('uploads') || url.searchParams.has('uploadId')) return this.handleUpload(request, response, url, path, body);
    switch (method) {
      case 'PUT': {
        const declared = request.headers['x-amz-checksum-sha256'];
        if (typeof declared === 'string' && declared !== createHash('sha256').update(body).digest('base64')) return this.error(response, 400, 'BadDigest');
        if (headerOf(request, 'if-none-match') === '*' && this.objects.has(path)) return this.error(response, 412, 'PreconditionFailed');
        const contentType = request.headers['content-type'];
        this.objects.set(path, { body, contentType });
        this.puts.push({ key: path, contentType, encryption: encryptionOf(request) });
        response.writeHead(200, { ETag: etagOf(body) }).end();
        return;
      }
      case 'GET': {
        const found = this.objects.get(path);
        if (found === undefined) return this.denyListing ? this.error(response, 403, 'AccessDenied') : this.error(response, 404, 'NoSuchKey');
        const type = { 'Content-Type': found.contentType ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' };
        const range = /^bytes=(\d+)-(\d*)$/.exec(headerOf(request, 'range') ?? '');
        if (range === null) {
          response.writeHead(200, { ...type, 'Content-Length': String(found.body.length) }).end(found.body);
          return;
        }
        const [from, to] = [Number(range[1]), Math.min(range[2] === '' ? Infinity : Number(range[2]), found.body.length - 1)];
        if (from > to) return this.error(response, 416, 'InvalidRange');
        response.writeHead(206, { ...type, 'Content-Length': String(to - from + 1), 'Content-Range': `bytes ${from}-${to}/${found.body.length}` }).end(found.body.subarray(from, to + 1));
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

  /** The four requests of an object that goes up in parts. */
  private handleUpload(request: IncomingMessage, response: ServerResponse, url: URL, path: string, body: Buffer): void {
    const answer = (xml: string): void => void response.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?>${xml}`);
    if (request.method === 'POST' && url.searchParams.has('uploads')) {
      const id = `upload-${this.puts.length}-${this.uploads.size}`;
      this.uploads.set(id, { put: { key: path, contentType: request.headers['content-type'], encryption: encryptionOf(request) }, parts: new Map() });
      return answer(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    const id = url.searchParams.get('uploadId') ?? '';
    const upload = this.uploads.get(id);
    if (upload?.put.key !== path) return this.error(response, 404, 'NoSuchUpload');
    if (request.method === 'PUT') {
      if (headerOf(request, 'x-amz-checksum-sha256') !== createHash('sha256').update(body).digest('base64')) return this.error(response, 400, 'BadDigest');
      const part = Number(url.searchParams.get('partNumber'));
      upload.parts.set(part, body);
      this.parts.push({ part, size: body.length });
      return void response.writeHead(200, { ETag: etagOf(body) }).end();
    }
    if (request.method === 'DELETE') {
      this.uploads.delete(id);
      return void response.writeHead(204).end();
    }
    const listed = [...body.toString().matchAll(/<Part>(.*?)<\/Part>/gs)].map(([, part]) => ({ number: Number(/<PartNumber>(\d+)</.exec(part!)?.[1]), etag: /<ETag>(.*?)</.exec(part!)?.[1]?.replaceAll('&quot;', '"') }));
    const parts = listed.map(({ number, etag }, i) => {
      const kept = upload.parts.get(number);
      return number === i + 1 && kept !== undefined && etag === etagOf(kept) ? kept : undefined;
    });
    if (parts.length !== upload.parts.size || !parts.every((part) => part !== undefined)) return this.error(response, 400, 'InvalidPart');
    this.objects.set(path, { body: Buffer.concat(parts), contentType: upload.put.contentType });
    this.puts.push(upload.put);
    this.uploads.delete(id);
    return answer('<CompleteMultipartUploadResult><ETag>"whole"</ETag></CompleteMultipartUploadResult>');
  }

  /** What is wrong with a request that comes with a temporary address (Signature Version 4 in the query string). */
  private addressRefusal(request: IncomingMessage, url: URL, body: Buffer): readonly [number, string] | undefined {
    const query = (name: string): string => url.searchParams.get(name) ?? '';
    const [stamp, signedHeaders, credential] = [query('X-Amz-Date'), query('X-Amz-SignedHeaders'), query('X-Amz-Credential')];
    const scope = credential.split('/').slice(1);
    const names = signedHeaders.split(';');
    const canonical = [
      request.method,
      decodeURIComponent(url.pathname).split('/').map(encoded).join('/'),
      [...url.searchParams]
        .filter(([name]) => name !== 'X-Amz-Signature')
        .map(([name, value]) => `${encoded(name)}=${encoded(value)}`)
        .sort()
        .join('&'),
      ...names.map((name) => `${name}:${(headerOf(request, name) ?? '').trim()}`),
      '',
      signedHeaders,
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', stamp, scope.join('/'), createHash('sha256').update(canonical).digest('hex')].join('\n');
    const key = scope.reduce<string | Buffer>((secret, part) => createHmac('sha256', secret).update(part).digest(), `AWS4${this.options.secret ?? 'test'}`);
    if (createHmac('sha256', key).update(toSign).digest('hex') !== query('X-Amz-Signature')) return [403, 'SignatureDoesNotMatch'];
    const signedAt = Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    if ((this.options.now?.() ?? new Date()).getTime() > signedAt + Number(query('X-Amz-Expires')) * 1000) return [403, 'AccessDenied'];
    if (Object.keys(request.headers).some((name) => name.startsWith('x-amz-') && !names.includes(name))) return [403, 'AccessDenied']; // HeadersNotSigned
    const checksum = url.searchParams.get('x-amz-checksum-crc32');
    if (checksum !== null && Buffer.from(checksum, 'base64').readUInt32BE() !== crc32(body)) return [400, 'BadDigest'];
    return undefined;
  }

  private error(response: ServerResponse, status: number, code: string): void {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message><RequestId>fake</RequestId></Error>`;
    response.writeHead(status, { 'Content-Type': 'application/xml' }).end(xml);
  }
}

const headerOf = (request: IncomingMessage, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

const encryptionOf = (request: IncomingMessage): RecordedPut['encryption'] => ({ algorithm: headerOf(request, 'x-amz-server-side-encryption'), kmsKeyId: headerOf(request, 'x-amz-server-side-encryption-aws-kms-key-id') });
const etagOf = (body: Buffer): string => `"${createHash('md5').update(body).digest('hex')}"`;

/** How S3 writes a part of an address: RFC 3986, which leaves fewer characters alone than `encodeURIComponent`. */
const encoded = (value: string): string => encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Started from the command line (the browser tests of the panel): `FAKE_S3_PORT`, `FAKE_S3_SECRET`, and `FAKE_S3_ORIGIN`, the page its CORS rule lets in. */
if (process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const { FAKE_S3_PORT, FAKE_S3_SECRET, FAKE_S3_ORIGIN } = process.env;
  const fake = new FakeS3Server(FAKE_S3_SECRET === undefined ? {} : { secret: FAKE_S3_SECRET });
  if (FAKE_S3_ORIGIN !== undefined) fake.origins.add(FAKE_S3_ORIGIN);
  void fake.start(Number(FAKE_S3_PORT ?? 0)).then((url) => console.log(`fake s3 on ${url}`));
}
