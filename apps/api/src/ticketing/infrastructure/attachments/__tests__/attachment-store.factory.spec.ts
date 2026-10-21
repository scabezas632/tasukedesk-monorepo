import { describe, expect, it } from 'vitest';
import type { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { attachmentStoreLabel, attachmentStoreOf } from '../attachment-store.factory.js';
import { parseAttachmentsEnv } from '../attachments.config.js';
import { FallbackAttachmentStore } from '../fallback-attachment.store.js';
import { GridFsAttachmentStore } from '../gridfs-attachment.store.js';
import { S3AttachmentStore } from '../s3-attachment.store.js';

/** Building a store opens nothing: the models are only asked for a connection on the first read or write. */
const models = {} as TenantModels;
const s3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'example-bucket', ATTACHMENT_S3_REGION: 'us-east-1' };

describe('the attachment store the configuration names', () => {
  it('is the store itself when there is no previous store', () => {
    expect(attachmentStoreOf(parseAttachmentsEnv({}), models)).toBeInstanceOf(GridFsAttachmentStore);
    expect(attachmentStoreOf(parseAttachmentsEnv(s3), models)).toBeInstanceOf(S3AttachmentStore);
  });

  it('wraps the current and the previous store during a change of store (ADR-0072 §4)', () => {
    expect(attachmentStoreOf(parseAttachmentsEnv({ ...s3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' }), models)).toBeInstanceOf(FallbackAttachmentStore);
    const toS3 = { ATTACHMENT_STORE_PREVIOUS: 's3', ATTACHMENT_PREVIOUS_S3_BUCKET: 'old-bucket', ATTACHMENT_PREVIOUS_S3_REGION: 'us-east-1' };
    expect(attachmentStoreOf(parseAttachmentsEnv(toS3), models)).toBeInstanceOf(FallbackAttachmentStore);
  });

  it('is labelled with its kind, and the bucket and region of S3', () => {
    expect(attachmentStoreLabel({ store: 'gridfs' })).toBe('gridfs');
    expect(attachmentStoreLabel(parseAttachmentsEnv(s3))).toBe('s3 (example-bucket, us-east-1)');
  });
});
