import { randomUUID } from 'node:crypto';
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

  it('answers None for a missing object the role may not list (403 instead of 404, SP-10: no s3:ListBucket)', async () => {
    server.denyListing = true;
    expect((await new S3AttachmentStore(client(), options).open({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() })).isNone()).toBe(true);
  });
});
