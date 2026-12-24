import { S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { InMemoryArticleImageStore } from '../../../../../test/fakes/in-memory-article-image.store.js';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { bytesOf } from '../article-image-bytes.js';
import { FallbackArticleImageStore } from '../fallback-article-image.store.js';
import { S3ArticleImageStore } from '../s3-article-image.store.js';
import type { S3ArticleImageStoreOptions } from '../s3-article-image.store.js';
import { articleImageStoreContract, webp } from './article-image-store.contract.js';

describe('InMemoryArticleImageStore', () => {
  articleImageStoreContract(() => new InMemoryArticleImageStore());
});

describe('S3ArticleImageStore (ADR-0170 §1: the bucket of the installation, in a folder of its own; here an S3-compatible server in the test process)', () => {
  const server = new FakeS3Server();
  let endpoint: string;
  const options: S3ArticleImageStoreOptions = { bucket: 'tasuke-attachments', prefix: 'org-files' };
  const client = (): S3Client => new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });

  beforeAll(async () => {
    endpoint = await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  articleImageStoreContract(() => new S3ArticleImageStore(client(), options));

  it('keys an image by prefix, organization and id under article-images/, as WebP and encrypted', async () => {
    const id = randomUUID();
    await new S3ArticleImageStore(client(), options).put(TEST_TENANT_ID, id, webp(1));
    await new S3ArticleImageStore(client(), { ...options, prefix: '', kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' }).put(TEST_TENANT_ID, id, webp(1));
    expect(server.keys()).toEqual([`tasuke-attachments/org-files/${TEST_TENANT_ID}/article-images/${id}`, `tasuke-attachments/${TEST_TENANT_ID}/article-images/${id}`]);
    expect(server.puts.map((put) => [put.contentType, put.encryption.algorithm, put.encryption.kmsKeyId])).toEqual([
      ['image/webp', 'AES256', undefined],
      ['image/webp', 'aws:kms', 'arn:aws:kms:eu-west-1:111122223333:key/k1'],
    ]);
  });

  it('has nothing where S3 answers 403, which also hides a missing object (SP-10), and says so in the log by its code only', async () => {
    const logger = new FakeAppLogger();
    const store = new S3ArticleImageStore(client(), options, logger);
    const id = randomUUID();
    expect((await store.open(TEST_TENANT_ID, id)).isNone()).toBe(true);
    expect(logger.warnings).toEqual([]);
    await store.put(TEST_TENANT_ID, id, webp(1));
    server.deny.add('GET');
    expect((await store.open(TEST_TENANT_ID, id)).isNone()).toBe(true);
    expect(logger.warnings).toEqual([{ event: 'article_image_read_forbidden', fields: { code: 'AccessDenied' } }]);
  });

  it('fails when the store does, instead of saying that there is nothing', async () => {
    const unreachable = new S3Client({ region: 'eu-west-1', endpoint: 'http://127.0.0.1:1', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });
    const store = new S3ArticleImageStore(unreachable, options);
    await expect(store.open(TEST_TENANT_ID, randomUUID())).rejects.toThrow();
    await expect(store.put(TEST_TENANT_ID, randomUUID(), webp(1))).rejects.toThrow();
  });
});

describe('FallbackArticleImageStore (ADR-0072 §4: during a change of store)', () => {
  const transition = () => {
    const [current, previous] = [new InMemoryArticleImageStore(), new InMemoryArticleImageStore()];
    return { current, previous, store: new FallbackArticleImageStore({ current, previous }) };
  };

  articleImageStoreContract(() => transition().store);

  it('writes to the current store only, reads what it does not have yet from the previous one, and prefers its own', async () => {
    const { current, previous, store } = transition();
    const [fresh, old] = [randomUUID(), randomUUID()];
    const read = async (id: string) => [...(await bytesOf((await store.open(TEST_TENANT_ID, id)).unwrap().content))];
    await store.put(TEST_TENANT_ID, fresh, webp(1));
    await previous.put(TEST_TENANT_ID, old, webp(2));
    expect([current.keys(), previous.keys()]).toEqual([[`${TEST_TENANT_ID}/${fresh}`], [`${TEST_TENANT_ID}/${old}`]]);
    expect(await read(old)).toEqual([...webp(2)]);
    await current.put(TEST_TENANT_ID, old, webp(3));
    expect(await read(old)).toEqual([...webp(3)]);
  });

  it('deletes from both, so nothing deleted comes back from the previous one', async () => {
    const { current, previous, store } = transition();
    const id = randomUUID();
    await Promise.all([current.put(TEST_TENANT_ID, id, webp(1)), previous.put(TEST_TENANT_ID, id, webp(1))]);
    await store.delete(TEST_TENANT_ID, id);
    expect([current.keys(), previous.keys()]).toEqual([[], []]);
  });
});
