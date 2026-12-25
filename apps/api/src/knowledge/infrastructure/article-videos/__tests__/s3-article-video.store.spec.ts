import { S3Client } from '@aws-sdk/client-s3';
import type { S3ClientConfig } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryArticleVideoStore } from '../../../../../test/fakes/in-memory-article-video.store.js';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { mp4 } from '../../../../../test/support/video-bucket.js';
import type { ArticleVideoFile, TemporaryAddress } from '../../../application/ports/article-videos.js';
import { S3ArticleVideoStore } from '../s3-article-video.store.js';
import type { S3ArticleVideoStoreOptions } from '../s3-article-video.store.js';
import { articleVideoStoreContract } from './article-video-store.contract.js';

const KMS_KEY = 'arn:aws:kms:eu-west-1:111122223333:key/k1';
const NOW = new Date('2026-12-25T12:00:00.700Z');
const HOUR = 60 * 60 * 1000;

describe('InMemoryArticleVideoStore', () => {
  articleVideoStoreContract(() => {
    const store = new InMemoryArticleVideoStore();
    return { store, send: (file, bytes) => Promise.resolve(store.arrive(file, bytes.length)) };
  });
});

/** ADR-0170 §1: here, an S3-compatible server in the test process, which checks every address as S3 does. */
describe('S3ArticleVideoStore', () => {
  const clock = new FakeClock(NOW);
  const server = new FakeS3Server({ now: () => clock.now() });
  let endpoint: string;
  const options: S3ArticleVideoStoreOptions = { bucket: 'tasuke-videos', prefix: 'videos' };
  const credentials = { accessKeyId: 'test', secretAccessKey: 'test' };
  const client = (settings: Partial<S3ClientConfig> = {}): S3Client => new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED', ...settings });
  const storeWith = (overrides: Partial<S3ArticleVideoStoreOptions> = {}, settings?: Partial<S3ClientConfig>) => new S3ArticleVideoStore(client(settings), { ...options, ...overrides }, clock);
  const fileOf = (videoId: string = randomUUID()): ArticleVideoFile => ({ tenantId: TEST_TENANT_ID, videoId, quality: '720p' });

  /** Follows an address as a browser does; `change` is what somebody else would do with it. */
  const follow = async ({ method, url, headers }: TemporaryAddress, change: { readonly method?: string; readonly body?: Uint8Array; readonly headers?: Record<string, string> } = {}) => {
    const answer = await fetch(url, { method: change.method ?? method, headers: { ...headers, ...change.headers }, ...((change.method ?? method) === 'PUT' ? { body: Buffer.from(change.body ?? mp4()) } : {}) });
    return { status: answer.status, bytes: new Uint8Array(await answer.arrayBuffer()), range: answer.headers.get('content-range') };
  };

  beforeAll(async () => {
    endpoint = await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  articleVideoStoreContract(() => {
    const store = storeWith();
    return { store, send: async (file, bytes) => expect((await follow(await store.uploadAddress(file, bytes.length), { body: bytes })).status).toBe(200) };
  });

  it('keys a version by prefix, organization, video and quality under article-videos/, as MP4', async () => {
    const [file, root] = [fileOf(), fileOf()];
    expect((await follow(await storeWith().uploadAddress(file, 64))).status).toBe(200);
    expect((await follow(await storeWith({ prefix: '' }).uploadAddress(root, 64))).status).toBe(200);
    expect(server.keys()).toEqual([`tasuke-videos/videos/${TEST_TENANT_ID}/article-videos/${file.videoId}/720p`, `tasuke-videos/${TEST_TENANT_ID}/article-videos/${root.videoId}/720p`]);
    expect(server.puts.map((put) => put.contentType)).toEqual(['video/mp4', 'video/mp4']);
  });

  it('takes only what was announced: that size, that type, that key and to be written', async () => {
    const store = storeWith();
    const address = await store.uploadAddress(fileOf(), 64);
    const elsewhere = { ...address, url: address.url.replace('/720p?', '/1080p?') };
    for (const [asked, change] of [[address, { body: mp4(65) }], [address, { body: mp4(63) }], [address, { headers: { 'content-type': 'text/html' } }], [address, { method: 'GET' }], [elsewhere, {}]] as const) {
      expect((await follow(asked, change)).status).toBe(403);
    }
    expect(server.keys()).toEqual([]);
    expect((await follow(address)).status).toBe(200);
  });

  it('writes a version once: nobody replaces with an address what an editor published (ADR-0170 §9)', async () => {
    const [store, file] = [storeWith(), fileOf()];
    const [first, second] = [await store.uploadAddress(file, 64), await store.uploadAddress(file, 64)];
    expect((await follow(first)).status).toBe(200);
    for (const address of [first, second]) expect((await follow(address)).status).toBe(412);
    expect((await follow(first, { headers: { 'if-none-match': 'x' } })).status).toBe(403);
    expect(server.puts).toHaveLength(1);
  });

  it('gives a version to watch, whole or by parts, with an address that writes nothing', async () => {
    const [store, file] = [storeWith(), fileOf()];
    await follow(await store.uploadAddress(file, 64));
    const address = await store.watchAddress(file);
    expect(await follow(address)).toEqual({ status: 200, bytes: mp4(), range: null });
    expect(await follow(address, { headers: { range: 'bytes=10-19' } })).toEqual({ status: 206, bytes: mp4().slice(10, 20), range: 'bytes 10-19/64' });
    expect((await follow(address, { method: 'PUT' })).status).toBe(403);
  });

  it('is good for an hour, and then for nothing', async () => {
    const [store, file] = [storeWith(), fileOf()];
    await follow(await store.uploadAddress(file, 64));
    const address = await store.watchAddress(file);
    expect(address.expiresAt).toEqual(new Date(Math.floor(NOW.getTime() / 1000) * 1000 + HOUR));
    clock.advance({ minutes: 59 });
    expect((await follow(address)).status).toBe(200);
    clock.advance({ minutes: 2 });
    expect((await follow(address)).status).toBe(403);
    clock.advance({ minutes: -61 });
  });

  it('says that an address ends when the credentials that signed it do, as those of a role', async () => {
    const expiration = new Date(NOW.getTime() + 20 * 60 * 1000);
    const { expiresAt } = await storeWith({}, { credentials: () => Promise.resolve({ ...credentials, expiration }) }).watchAddress(fileOf());
    expect(expiresAt).toEqual(new Date('2026-12-25T12:20:00.000Z'));
  });

  it('has the browser ask for the key of the installation when there is one, and only then', async () => {
    const address = await storeWith({ kmsKeyId: KMS_KEY }).uploadAddress(fileOf(), 64);
    expect(address.headers).toEqual({ 'content-type': 'video/mp4', 'if-none-match': '*', 'x-amz-server-side-encryption': 'aws:kms', 'x-amz-server-side-encryption-aws-kms-key-id': KMS_KEY });
    expect((await follow(address, { headers: { 'x-amz-server-side-encryption': 'AES256' } })).status).toBe(403);
    expect((await follow(address)).status).toBe(200);
    expect(server.puts[0]?.encryption).toEqual({ algorithm: 'aws:kms', kmsKeyId: KMS_KEY });
    expect((await storeWith().uploadAddress(fileOf(), 64)).headers).toEqual({ 'content-type': 'video/mp4', 'if-none-match': '*' });
  });

  it('does not take for a video what is not an MP4, whatever its size and type say', async () => {
    const [store, file] = [storeWith(), fileOf()];
    await follow(await store.uploadAddress(file, 64), { body: new Uint8Array(64).fill(0x3c) });
    expect(await store.arrived(file, 64)).toBe(false);
  });

  it('knows of nothing where S3 answers 403, which also hides a missing object (SP-10), and says so in the log by its code only', async () => {
    const logger = new FakeAppLogger();
    const store = new S3ArticleVideoStore(client(), options, clock, logger);
    expect(await store.arrived(fileOf(), 64)).toBe(false);
    expect(logger.warnings).toEqual([]);
    server.denyListing = true;
    expect(await store.arrived(fileOf(), 64)).toBe(false);
    expect(logger.warnings).toEqual([{ event: 'article_video_read_forbidden', fields: { code: 'AccessDenied' } }]);
  });

  it('fails when the store does, instead of saying that the video did not arrive', async () => {
    const store = storeWith({}, { endpoint: 'http://127.0.0.1:1' });
    await expect(store.arrived(fileOf(), 64)).rejects.toThrow();
    await expect(store.delete(TEST_TENANT_ID, randomUUID())).rejects.toThrow();
  });

  it('gives no address for what is not an id', async () => {
    await expect(storeWith().watchAddress(fileOf('../attachments/x'))).rejects.toThrow(TypeError);
    await expect(storeWith().uploadAddress(fileOf('nada'), 64)).rejects.toThrow(TypeError);
  });
});
