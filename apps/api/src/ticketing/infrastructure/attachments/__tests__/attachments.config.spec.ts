import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseAttachmentsEnv } from '../attachments.config.js';

const s3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'acme-tasuke-attachments', ATTACHMENT_S3_REGION: 'sa-east-1' };

describe('the attachment store configuration (P10: ATTACHMENT_STORE=gridfs|s3)', () => {
  it('keeps the attachments in GridFS unless told otherwise', () => {
    expect(parseAttachmentsEnv({})).toEqual({ store: 'gridfs' });
    expect(parseAttachmentsEnv({ ATTACHMENT_STORE: ' GridFS ' })).toEqual({ store: 'gridfs' });
  });

  it('reads the bucket, the region and the prefix of S3 (default prefix "attachments"), and no credential', () => {
    expect(parseAttachmentsEnv(s3)).toEqual({ store: 's3', s3: { bucket: 'acme-tasuke-attachments', region: 'sa-east-1', prefix: 'attachments' } });
    expect(parseAttachmentsEnv({ ...s3, ATTACHMENT_S3_PREFIX: '/tasuke/prod/' }).s3?.prefix).toBe('tasuke/prod');
    expect(parseAttachmentsEnv({ ...s3, ATTACHMENT_S3_PREFIX: '' }).s3?.prefix).toBe('');
  });

  it('takes an optional KMS key (SSE-KMS) and an optional S3-compatible endpoint', () => {
    expect(parseAttachmentsEnv({ ...s3, ATTACHMENT_S3_KMS_KEY_ID: 'alias/tasuke', ATTACHMENT_S3_ENDPOINT: 'http://minio:9000' }).s3).toEqual({
      bucket: 'acme-tasuke-attachments',
      region: 'sa-east-1',
      prefix: 'attachments',
      kmsKeyId: 'alias/tasuke',
      endpoint: 'http://minio:9000',
    });
  });

  it.each<[string, NodeJS.ProcessEnv, string[]]>([
    ['an unknown store', { ATTACHMENT_STORE: 'disk' }, ['ATTACHMENT_STORE']],
    ['S3 without a bucket nor a region', { ATTACHMENT_STORE: 's3' }, ['ATTACHMENT_S3_BUCKET', 'ATTACHMENT_S3_REGION']],
    ['a bucket name S3 refuses', { ...s3, ATTACHMENT_S3_BUCKET: 'Acme_Bucket' }, ['ATTACHMENT_S3_BUCKET']],
    ['a region that is not one', { ...s3, ATTACHMENT_S3_REGION: 'chile' }, ['ATTACHMENT_S3_REGION']],
    ['a prefix with an empty segment', { ...s3, ATTACHMENT_S3_PREFIX: 'a//b' }, ['ATTACHMENT_S3_PREFIX']],
    ['an endpoint that is not a URL', { ...s3, ATTACHMENT_S3_ENDPOINT: 'minio:9000' }, ['ATTACHMENT_S3_ENDPOINT']],
  ])('fails the boot for %s, naming the variables only', (_, env, variables) => {
    let failure: unknown;
    try {
      parseAttachmentsEnv(env);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(InvalidEnvironmentError);
    expect((failure as InvalidEnvironmentError).variables).toEqual(variables);
  });
});
