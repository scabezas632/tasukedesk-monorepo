import { createHash, randomUUID } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { S3AttachmentStore } from '../s3-attachment.store.js';
import type { S3AttachmentStoreOptions } from '../s3-attachment.store.js';
import { attachmentStoreContract } from './attachment-store.contract.js';

describe('S3AttachmentStore (P10: an S3 bucket, here an S3-compatible server in the test process)', () => {
  const server = new FakeS3Server();
  let endpoint: string;
  const options: S3AttachmentStoreOptions = { bucket: 'tasuke-attachments', prefix: 'org-files' };
  const client = (): S3Client =>
    new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });

  beforeAll(async () => {
    endpoint = await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  attachmentStoreContract(() => new S3AttachmentStore(client(), options));

  it('keys an object by prefix, organization and attachment id, never by a file name', async () => {
    const attachmentId = randomUUID();
    await new S3AttachmentStore(client(), options).put({ tenantId: TEST_TENANT_ID, attachmentId }, [Buffer.from('x')], { contentType: 'text/plain' });
    expect(server.keys()).toEqual([`tasuke-attachments/org-files/${TEST_TENANT_ID}/${attachmentId}`]);
  });

  it('asks for SSE-S3 by default and for SSE-KMS with the key when one is configured', async () => {
    await new S3AttachmentStore(client(), options).put({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() }, [Buffer.from('a')], { contentType: 'text/plain' });
    await new S3AttachmentStore(client(), { ...options, kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' }).put({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() }, [Buffer.from('b')], {
      contentType: 'text/plain',
    });
    expect(server.puts.map((put) => put.encryption)).toEqual([
      { algorithm: 'AES256', kmsKeyId: undefined },
      { algorithm: 'aws:kms', kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' },
    ]);
  });

  describe('a content that is longer than a part', () => {
    const PART = 8;
    const store = (over: Partial<S3AttachmentStoreOptions> = {}) => new S3AttachmentStore(client(), { ...options, partBytes: PART, ...over });
    const key = () => ({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() });
    const readAll = async (from: S3AttachmentStore, of: ReturnType<typeof key>) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of (await from.open(of)).unwrap()) chunks.push(chunk);
      return Buffer.concat(chunks).toString();
    };

    it.each([
      ['in chunks of any size', ['ab', 'cdefghijklmnopq', '', 'rst', 'uvwxyz'], [8, 8, 8, 2]],
      ['whose last part is whole', ['abcdefgh', 'ijklmnop'], [8, 8]],
    ])('goes up in parts, %s, and reads as one', async (_, chunks, sizes) => {
      const [one, text] = [key(), chunks.join('')];
      expect(await store().put(one, chunks.map((chunk) => Buffer.from(chunk)), { contentType: 'application/zip' })).toEqual({ size: text.length, sha256: createHash('sha256').update(text).digest('hex') });
      expect(await readAll(store(), one)).toBe(text);
      expect(server.parts.map(({ size }) => size)).toEqual(sizes);
      expect(server.puts).toEqual([{ key: server.keys()[0], contentType: 'application/zip', encryption: { algorithm: 'AES256', kmsKeyId: undefined } }]);
      expect(server.unfinished()).toBe(0);
    });

    it('goes up in one request when it fits in a part, and is encrypted with the key that is configured when it does not', async () => {
      await store().put(key(), [Buffer.from('abcd'), Buffer.from('efgh')], { contentType: 'application/zip' });
      expect(server.parts).toEqual([]);
      await store({ kmsKeyId: 'k1' }).put(key(), [Buffer.from('abcdefghi')], { contentType: 'application/zip' });
      expect(server.puts.map((put) => put.encryption)).toEqual([{ algorithm: 'AES256', kmsKeyId: undefined }, { algorithm: 'aws:kms', kmsKeyId: 'k1' }]);
    });

    it('leaves the one there was, and no part behind, when it breaks halfway', async () => {
      const one = key();
      await store().put(one, [Buffer.from('before')], { contentType: 'application/zip' });
      async function* halfway(): AsyncIterable<Uint8Array> {
        yield await Promise.resolve(Buffer.from('abcdefghijkl'));
        yield await Promise.resolve(Buffer.from('mnopqrst'));
        throw new Error('The reading broke');
      }
      await expect(store().put(one, halfway(), { contentType: 'application/zip' })).rejects.toThrow('The reading broke');
      expect(server.parts.length).toBeGreaterThan(0);
      expect(server.unfinished()).toBe(0);
      expect(await readAll(store(), one)).toBe('before');
    });

    it('closes what it was reading when the bucket refuses a part', async () => {
      server.deny.add('PUT');
      let closed = false;
      async function* content(): AsyncIterable<Uint8Array> {
        try {
          for (const text of ['abcdefgh', 'ijklmnop', 'qrstuvwx', 'yz']) yield await Promise.resolve(Buffer.from(text));
        } finally {
          closed = true;
        }
      }
      await expect(store().put(key(), content(), { contentType: 'application/zip' })).rejects.toThrow();
      expect([closed, server.unfinished()]).toEqual([true, 0]);
    });

    it('says why it broke, though the role may not abort what it began', async () => {
      server.deny.add('DELETE');
      async function* halfway(): AsyncIterable<Uint8Array> {
        yield await Promise.resolve(Buffer.from('abcdefghijklmnopq'));
        throw new Error('The reading broke');
      }
      await expect(store().put(key(), halfway(), { contentType: 'application/zip' })).rejects.toThrow('The reading broke');
      expect(server.unfinished()).toBe(1); // the lifecycle of the bucket takes it away
    });
  });

  it('answers None for a missing object the role may not list (403 instead of 404, SP-10: no s3:ListBucket)', async () => {
    server.denyListing = true;
    expect((await new S3AttachmentStore(client(), options).open({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() })).isNone()).toBe(true);
  });
});
