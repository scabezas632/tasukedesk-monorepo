import { describe, expect, it } from 'vitest';
import type { TenantModels } from '../../../../../shared/infrastructure/persistence/tenant-models.js';
import { attachmentStoreIdentity } from '../../attachment-store.factory.js';
import { parseAttachmentsEnv } from '../../attachments.config.js';
import { GridFsAttachmentStore } from '../../gridfs-attachment.store.js';
import { S3AttachmentStore } from '../../s3-attachment.store.js';
import { copyStoresOf, runAttachmentsCommand } from '../attachments.command.js';

const s3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'example-bucket', ATTACHMENT_S3_REGION: 'us-east-1' };
/** Building a store opens nothing. */
const models = {} as TenantModels;

function output(): { write(text: string): boolean; text(): string } {
  const chunks: string[] = [];
  return { write: (text) => chunks.push(text) > 0, text: () => chunks.join('') };
}

describe('attachments copy-store (ADR-0072 §4 step 2)', () => {
  it('refuses to run without a previous store, saying which variable to set, before it opens any database', async () => {
    const out = output();

    const code = await runAttachmentsCommand(['copy-store'], { ...s3, MONGODB_URI: 'mongodb://nowhere.invalid:1/tasuke' }, out);

    expect(code).toBe(1);
    expect(out.text()).toContain('no previous attachment store is configured');
    expect(out.text()).toContain('ATTACHMENT_STORE_PREVIOUS');
  });

  it('names only the invalid variable of a malformed attachment configuration, never its value', async () => {
    const out = output();

    const code = await runAttachmentsCommand(['copy-store'], { ...s3, ATTACHMENT_STORE_PREVIOUS: 'floppy-disk' }, out);

    expect(code).toBe(1);
    expect(out.text()).toContain('ATTACHMENT_STORE_PREVIOUS');
    expect(out.text()).not.toContain('floppy-disk');
  });

  it.each([[[]], [['copy']], [['copy-store', '--force']], [['copy-store', '--verify', 'extra']]])('answers a usage error to %j', async (args) => {
    const out = output();

    expect(await runAttachmentsCommand(args, { ...s3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' }, out)).toBe(64);
    expect(out.text()).toContain('usage: attachments copy-store [--verify]');
  });

  it('builds the previous and the current store apart, never the fallback over them, and names the pair without credentials', () => {
    const stores = copyStoresOf(parseAttachmentsEnv({ ...s3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' }), models);

    expect(stores?.previous).toBeInstanceOf(GridFsAttachmentStore);
    expect(stores?.current).toBeInstanceOf(S3AttachmentStore);
    expect(stores?.pair).toEqual({ previous: 'gridfs', current: 's3:aws/example-bucket/attachments' });
    expect(copyStoresOf(parseAttachmentsEnv(s3), models)).toBeUndefined();
  });
});

describe('the identity of an attachment store', () => {
  it('is what tells two stores apart: the kind, and the endpoint, bucket and prefix of S3 (not the region)', () => {
    expect(attachmentStoreIdentity({ store: 'gridfs' })).toBe('gridfs');
    expect(attachmentStoreIdentity({ store: 's3', s3: { bucket: 'b', region: 'us-east-1', prefix: 'tasuke/files' } })).toBe('s3:aws/b/tasuke/files');
    expect(attachmentStoreIdentity({ store: 's3', s3: { bucket: 'b', region: 'eu-west-1', prefix: 'tasuke/files' } })).toBe('s3:aws/b/tasuke/files');
    expect(attachmentStoreIdentity({ store: 's3', s3: { bucket: 'b', region: 'us-east-1', prefix: '', endpoint: 'http://MinIO.local:9000/' } })).toBe('s3:minio.local:9000/b/');
  });

  it('never carries credentials an endpoint may embed', () => {
    expect(attachmentStoreIdentity({ store: 's3', s3: { bucket: 'b', region: 'us-east-1', prefix: 'p', endpoint: 'https://key:secret@minio.local' } })).toBe('s3:minio.local/b/p');
  });
});
