import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from './support/mongo.js';
import type { TestDatabase } from './support/mongo.js';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { runAttachmentsCommand } from '../src/ticketing/infrastructure/attachments/copy-store/attachments.command.js';
import { ARTICLE_IMAGES_COLLECTION } from '../src/knowledge/infrastructure/persistence/article-image.schema.js';
import { copyArticleImages } from '../src/knowledge/infrastructure/article-images/copy-article-images.js';
import { ARTICLE_IMAGES_BUCKET } from '../src/knowledge/infrastructure/article-images/gridfs-article-image.store.js';

const ACME = TenantId('00000000-0000-7000-8000-0000000000a1');
const GLOBEX = TenantId('00000000-0000-7000-8000-0000000000b2');
const INITECH = TenantId('00000000-0000-7000-8000-0000000000c3');
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-12-24T12:00:00.000Z');
const idOf = (n: number): string => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const bytesOf = (n: number): Buffer => Buffer.from(`image ${n}`);

/** As much of S3 as the store asks for: objects by their path. `onPut` runs once an object is written. */
class ObjectServer {
  readonly objects = new Map<string, Buffer>();
  puts = 0;
  onPut: (path: string) => Promise<void> = () => Promise.resolve();
  private readonly server: Server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? '').split('?')[0] ?? '');
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      const answer = (status: number, body?: Buffer | string): void => void response.writeHead(status, body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }).end(body);
      const stored = this.objects.get(path);
      if (request.method === 'PUT') {
        this.puts += 1;
        this.objects.set(path, Buffer.concat(parts));
        void this.onPut(path).then(() => answer(200));
      } else if (request.method === 'DELETE') {
        this.objects.delete(path);
        answer(204);
      } else if (stored === undefined) answer(404, '<Error><Code>NoSuchKey</Code></Error>');
      else answer(200, stored);
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

describe('attachments copy-store over the images of the articles (ADR-0170 §1, ADR-0072 §4)', () => {
  let db: TestDatabase;
  let globex: Connection;
  let s3: ObjectServer;
  let env: NodeJS.ProcessEnv;

  beforeAll(async () => {
    db = await openTestDatabase();
    globex = db.connection.useDb(`${db.dbName}_globex`, { useCache: true });
    await db.directory.collection(DIRECTORY_COLLECTIONS.tenants).insertMany([
      { _id: toBinary(ACME), location: { kind: 'SHARED' } },
      { _id: toBinary(GLOBEX), location: { kind: 'DATABASE', database: globex.name } },
      { _id: toBinary(INITECH), location: { kind: 'SHARED' } },
    ] as never[]);
  });
  afterAll(async () => {
    await globex.dropDatabase();
    await db.close();
  });
  beforeEach(async () => {
    s3 = new ObjectServer();
    const uri = new URL(db.uri);
    uri.pathname = `/${db.dbName}`;
    env = {
      MONGODB_URI: uri.toString(),
      ATTACHMENT_STORE: 's3',
      ATTACHMENT_S3_BUCKET: 'files',
      ATTACHMENT_S3_REGION: 'us-east-1',
      ATTACHMENT_S3_PREFIX: 'tasuke',
      ATTACHMENT_S3_ENDPOINT: await s3.start(),
      ATTACHMENT_STORE_PREVIOUS: 'gridfs',
    };
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await s3.stop();
    for (const connection of [db.connection, globex]) for (const name of [ARTICLE_IMAGES_COLLECTION, `${ARTICLE_IMAGES_BUCKET}.files`, `${ARTICLE_IMAGES_BUCKET}.chunks`]) await connection.collection(name).deleteMany({});
  });

  const databaseOf = (tenantId: TenantId): Connection => (tenantId === GLOBEX ? globex : db.connection);
  async function row(tenantId: TenantId, n: number, removedAt: Date | null = null): Promise<void> {
    await databaseOf(tenantId)
      .collection(ARTICLE_IMAGES_COLLECTION)
      .insertOne({ _id: toBinary(idOf(n)), tenantId: toBinary(tenantId), productId: toBinary(PRODUCT), width: 1, height: 1, size: bytesOf(n).length, createdAt: NOW, createdBy: null, usedAt: NOW, removedAt } as never);
  }
  /** The bytes of an image as the previous store, GridFS, keeps them. */
  async function file(tenantId: TenantId, n: number): Promise<void> {
    const connection = databaseOf(tenantId);
    const key = { _id: toBinary(idOf(n)), length: bytesOf(n).length, chunkSize: 261120, uploadDate: NOW, filename: idOf(n), metadata: { tenantId: toBinary(tenantId) } };
    await connection.collection(`${ARTICLE_IMAGES_BUCKET}.files`).insertOne(key as never);
    await connection.collection(`${ARTICLE_IMAGES_BUCKET}.chunks`).insertOne({ files_id: key._id, n: 0, data: bytesOf(n) });
  }
  const run = async (...flags: string[]): Promise<{ readonly code: number; readonly lines: string[] }> => {
    const chunks: string[] = [];
    const code = await runAttachmentsCommand(['copy-store', ...flags], env, { write: (text) => chunks.push(text) }, [copyArticleImages]);
    return { code, lines: chunks.join('').split('\n').filter((line) => line.includes('article_image')) };
  };
  const keyOf = (tenantId: TenantId, n: number): string => `/files/tasuke/${tenantId}/article-images/${idOf(n)}`;

  it('copies the images of every organization, once, and says so by ids, counts and bytes', async () => {
    for (const [tenantId, n] of [[ACME, 1], [ACME, 2], [GLOBEX, 3]] as const) {
      await row(tenantId, n);
      await file(tenantId, n);
    }
    await row(ACME, 4, NOW); // being deleted: nothing to copy

    expect((await run('--verify')).code).toBe(1);
    expect(s3.puts).toBe(0);
    const first = await run();
    expect(first).toEqual({
      code: 0,
      lines: [
        `article_images_copy_organization tenant=${ACME} copied=2 alreadyPresent=0 missing=0 bytes=14`,
        `article_images_copy_organization tenant=${GLOBEX} copied=1 alreadyPresent=0 missing=0 bytes=7`,
        `article_images_copy_organization tenant=${INITECH} copied=0 alreadyPresent=0 missing=0 bytes=0`,
        'article_images_copy_finished organizations=3 copied=3 alreadyPresent=0 missing=0 bytes=21',
      ],
    });
    expect([...s3.objects].sort()).toEqual([[keyOf(ACME, 1), bytesOf(1)], [keyOf(ACME, 2), bytesOf(2)], [keyOf(GLOBEX, 3), bytesOf(3)]]);

    expect((await run()).lines.at(-1)).toBe('article_images_copy_finished organizations=3 copied=0 alreadyPresent=3 missing=0 bytes=0');
    expect(s3.puts).toBe(3);
    const verified = await run('--verify');
    expect([verified.code, verified.lines.at(-1)]).toEqual([0, 'article_images_verify_finished organizations=3 present=3 missing=0 bytes=21']);
  });

  it('fails, by id, for an image neither store has, and copies the others', async () => {
    await row(ACME, 1);
    await row(ACME, 2);
    await file(ACME, 2);
    const { code, lines } = await run();
    expect(code).toBe(1);
    expect(lines).toContain(`article_image_copy_missing tenant=${ACME} image=${idOf(1)}`);
    expect(lines.at(-1)).toBe('article_images_copy_finished organizations=3 copied=1 alreadyPresent=0 missing=1 bytes=7');
    const verified = await run('--verify');
    expect([verified.code, verified.lines[0]]).toEqual([1, `article_image_verify_missing tenant=${ACME} image=${idOf(1)}`]);
  });

  it('writes again an image the current store has cut short', async () => {
    await row(ACME, 1);
    await file(ACME, 1);
    s3.objects.set(keyOf(ACME, 1), Buffer.from('im'));
    expect((await run('--verify')).code).toBe(1);
    expect((await run()).code).toBe(0);
    expect(s3.objects.get(keyOf(ACME, 1))).toEqual(bytesOf(1));
  });

  it('withdraws the copy of an image that was deleted while it was copied', async () => {
    await row(ACME, 1);
    await file(ACME, 1);
    s3.onPut = async () => void (await db.connection.collection(ARTICLE_IMAGES_COLLECTION).deleteMany({}));
    const { code, lines } = await run();
    expect([code, lines.at(-1)]).toEqual([0, 'article_images_copy_finished organizations=3 copied=0 alreadyPresent=0 missing=0 bytes=0']);
    expect([...s3.objects.keys()]).toEqual([]);
  });
});
