import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseAttachmentsEnv } from '../attachments.config.js';

const MIB = 1024 * 1024;
const defaults = { limits: { maxFileBytes: 10 * MIB, maxInboundMessageBytes: 25 * MIB, maxOutboundMessageBytes: 18 * MIB, maxFilesPerMessage: 10, maxFieldFiles: 10, maxFieldBytes: 25 * MIB }, extraTypes: [] };
const s3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'acme-tasuke-attachments', ATTACHMENT_S3_REGION: 'sa-east-1' };

describe('the attachment store configuration (P10: ATTACHMENT_STORE=gridfs|s3)', () => {
  it('keeps the attachments in GridFS unless told otherwise', () => {
    expect(parseAttachmentsEnv({})).toEqual({ store: 'gridfs', ...defaults });
    expect(parseAttachmentsEnv({ ATTACHMENT_STORE: ' GridFS ' })).toEqual({ store: 'gridfs', ...defaults });
  });

  it('reads the bucket, the region and the prefix of S3 (default prefix "attachments"), and no credential', () => {
    expect(parseAttachmentsEnv(s3)).toEqual({ store: 's3', s3: { bucket: 'acme-tasuke-attachments', region: 'sa-east-1', prefix: 'attachments' }, ...defaults });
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

  it('takes the limits of the installation (ADR-0049 §2) and the types it adds (only zip)', () => {
    const config = parseAttachmentsEnv({
      ATTACHMENT_MAX_FILE_BYTES: '5242880',
      ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES: '20971520',
      ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES: '10485760',
      ATTACHMENT_MAX_FILES_PER_MESSAGE: '5',
      ATTACHMENT_MAX_FIELD_FILES: '4',
      ATTACHMENT_MAX_FIELD_BYTES: '15728640',
      ATTACHMENT_EXTRA_TYPES: ' ZIP ',
    });
    expect(config.limits).toEqual({ maxFileBytes: 5 * MIB, maxInboundMessageBytes: 20 * MIB, maxOutboundMessageBytes: 10 * MIB, maxFilesPerMessage: 5, maxFieldFiles: 4, maxFieldBytes: 15 * MIB });
    expect(config.extraTypes).toEqual(['zip']);
  });

  it('takes a limit of its own for the files a customer sends (ADR-0162 §1), above what a reply may send', () => {
    expect(parseAttachmentsEnv({}).limits).not.toHaveProperty('maxCustomerBytes');
    expect(parseAttachmentsEnv({ ATTACHMENT_MAX_CUSTOMER_BYTES: '36700160' }).limits).toEqual({ ...defaults.limits, maxCustomerBytes: 35 * MIB });
  });

  it('takes the Excel workbooks of before 2007 as an extra type (ADR-0180)', () => {
    expect(parseAttachmentsEnv({ ATTACHMENT_EXTRA_TYPES: 'xls' }).extraTypes).toEqual(['xls']);
    expect(parseAttachmentsEnv({ ATTACHMENT_EXTRA_TYPES: 'zip,mpp, XLS' }).extraTypes).toEqual(['zip', 'mpp', 'xls']);
  });

  it('takes the Microsoft Project files as an extra type (ADR-0162 §2)', () => {
    expect(parseAttachmentsEnv({ ATTACHMENT_EXTRA_TYPES: 'mpp' }).extraTypes).toEqual(['mpp']);
    expect(parseAttachmentsEnv({ ATTACHMENT_EXTRA_TYPES: 'zip, MPP' }).extraTypes).toEqual(['zip', 'mpp']);
  });

  describe('a previous store during a change of store (ADR-0072 §4: ATTACHMENT_STORE_PREVIOUS)', () => {
    const previousS3 = { ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: 'acme-old-attachments', ATTACHMENT_PREVIOUS_S3_REGION: 'us-east-1' };

    it('has no previous store unless told so: no transition', () => {
      expect(parseAttachmentsEnv(s3)).not.toHaveProperty('previous');
      expect(parseAttachmentsEnv({ ...s3, ATTACHMENT_STORE_PREVIOUS: ' ' })).not.toHaveProperty('previous');
    });

    it('reads GridFS as the previous store of an S3 one', () => {
      expect(parseAttachmentsEnv({ ...s3, ATTACHMENT_STORE_PREVIOUS: ' GridFS ' }).previous).toEqual({ store: 'gridfs' });
    });

    it('reads an S3 previous store with the same shape and defaults as the current one', () => {
      expect(parseAttachmentsEnv(previousS3)).toMatchObject({ store: 'gridfs', previous: { store: 's3', s3: { bucket: 'acme-old-attachments', region: 'us-east-1', prefix: 'attachments' } } });
      expect(
        parseAttachmentsEnv({ ...previousS3, ATTACHMENT_PREVIOUS_S3_PREFIX: '/old/', ATTACHMENT_PREVIOUS_S3_KMS_KEY_ID: 'alias/old', ATTACHMENT_PREVIOUS_S3_ENDPOINT: 'http://minio:9000' }).previous,
      ).toEqual({ store: 's3', s3: { bucket: 'acme-old-attachments', region: 'us-east-1', prefix: 'old', kmsKeyId: 'alias/old', endpoint: 'http://minio:9000' } });
    });

    it('takes another prefix or another endpoint of the same bucket as a different store', () => {
      const sameBucket = { ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: s3.ATTACHMENT_S3_BUCKET, ATTACHMENT_PREVIOUS_S3_REGION: s3.ATTACHMENT_S3_REGION };
      expect(parseAttachmentsEnv({ ...s3, ...sameBucket, ATTACHMENT_PREVIOUS_S3_PREFIX: 'old' }).previous?.store).toBe('s3');
      expect(parseAttachmentsEnv({ ...s3, ...sameBucket, ATTACHMENT_PREVIOUS_S3_ENDPOINT: 'http://minio:9000' }).previous?.store).toBe('s3');
    });
  });

  it.each<[string, NodeJS.ProcessEnv, string[]]>([
    ['a limit that is not a whole number of bytes', { ATTACHMENT_MAX_FILE_BYTES: '10MB' }, ['ATTACHMENT_MAX_FILE_BYTES']],
    ['a field quota that is not a whole number of files (ADR-0143 §5)', { ATTACHMENT_MAX_FIELD_FILES: '2.5' }, ['ATTACHMENT_MAX_FIELD_FILES']],
    ['a field quota of no files', { ATTACHMENT_MAX_FIELD_FILES: '0' }, ['ATTACHMENT_MAX_FIELD_FILES']],
    ['a field quota of more files than a field form may give', { ATTACHMENT_MAX_FIELD_FILES: '101' }, ['ATTACHMENT_MAX_FIELD_FILES']],
    ['a field quota that is not a whole number of bytes', { ATTACHMENT_MAX_FIELD_BYTES: '25MB' }, ['ATTACHMENT_MAX_FIELD_BYTES']],
    ['a file larger than what a reply may send', { ATTACHMENT_MAX_FILE_BYTES: String(20 * MIB) }, ['ATTACHMENT_MAX_FILE_BYTES']],
    ['a customer limit that is not a whole number of bytes', { ATTACHMENT_MAX_CUSTOMER_BYTES: '35MB' }, ['ATTACHMENT_MAX_CUSTOMER_BYTES']],
    ['a customer limit under the one of any message that comes in', { ATTACHMENT_MAX_CUSTOMER_BYTES: String(20 * MIB) }, ['ATTACHMENT_MAX_CUSTOMER_BYTES']],
    ['a customer limit over what a mailbox receives', { ATTACHMENT_MAX_CUSTOMER_BYTES: String(50 * MIB + 1) }, ['ATTACHMENT_MAX_CUSTOMER_BYTES']],
    ['an extra type that is always denied', { ATTACHMENT_EXTRA_TYPES: 'zip,exe' }, ['ATTACHMENT_EXTRA_TYPES']],
    ['an unknown store', { ATTACHMENT_STORE: 'disk' }, ['ATTACHMENT_STORE']],
    ['S3 without a bucket nor a region', { ATTACHMENT_STORE: 's3' }, ['ATTACHMENT_S3_BUCKET', 'ATTACHMENT_S3_REGION']],
    ['a bucket name S3 refuses', { ...s3, ATTACHMENT_S3_BUCKET: 'Acme_Bucket' }, ['ATTACHMENT_S3_BUCKET']],
    ['a region that is not one', { ...s3, ATTACHMENT_S3_REGION: 'chile' }, ['ATTACHMENT_S3_REGION']],
    ['a prefix with an empty segment', { ...s3, ATTACHMENT_S3_PREFIX: 'a//b' }, ['ATTACHMENT_S3_PREFIX']],
    ['an endpoint that is not a URL', { ...s3, ATTACHMENT_S3_ENDPOINT: 'minio:9000' }, ['ATTACHMENT_S3_ENDPOINT']],
    ['an unknown previous store', { ATTACHMENT_STORE_PREVIOUS: 'disk' }, ['ATTACHMENT_STORE_PREVIOUS']],
    ['GridFS as the previous store of GridFS', { ATTACHMENT_STORE_PREVIOUS: 'gridfs' }, ['ATTACHMENT_STORE_PREVIOUS']],
    ['a previous S3 store without a bucket nor a region', { ATTACHMENT_STORE_PREVIOUS: 's3' }, ['ATTACHMENT_PREVIOUS_S3_BUCKET', 'ATTACHMENT_PREVIOUS_S3_REGION']],
    ['a previous bucket name S3 refuses', { ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: 'Old_Bucket', ATTACHMENT_PREVIOUS_S3_REGION: 'us-east-1' }, ['ATTACHMENT_PREVIOUS_S3_BUCKET']],
    ['a previous endpoint that is not a URL', { ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: 'old-bucket', ATTACHMENT_PREVIOUS_S3_REGION: 'us-east-1', ATTACHMENT_PREVIOUS_S3_ENDPOINT: 'minio' }, ['ATTACHMENT_PREVIOUS_S3_ENDPOINT']],
    [
      'the current bucket and prefix as the previous store',
      { ...s3, ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: s3.ATTACHMENT_S3_BUCKET, ATTACHMENT_PREVIOUS_S3_REGION: s3.ATTACHMENT_S3_REGION, ATTACHMENT_PREVIOUS_S3_PREFIX: '/attachments/' },
      ['ATTACHMENT_STORE_PREVIOUS'],
    ],
    [
      'the current bucket in another region as the previous store',
      { ...s3, ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: s3.ATTACHMENT_S3_BUCKET, ATTACHMENT_PREVIOUS_S3_REGION: 'us-east-1' },
      ['ATTACHMENT_STORE_PREVIOUS'],
    ],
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
