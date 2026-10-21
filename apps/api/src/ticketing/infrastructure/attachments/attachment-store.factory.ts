import { S3Client } from '@aws-sdk/client-s3';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { AttachmentStoreConfig, AttachmentsConfig } from './attachments.config.js';
import { FallbackAttachmentStore } from './fallback-attachment.store.js';
import type { ProbedAttachmentStore } from './fallback-attachment.store.js';
import { GridFsAttachmentStore } from './gridfs-attachment.store.js';
import { S3AttachmentStore } from './s3-attachment.store.js';

/** One store: GridFS in the organization's database, or S3 with the default credential chain of the SDK (IRSA on EKS, no static keys). */
function storeOf(config: AttachmentStoreConfig, models: TenantModels): ProbedAttachmentStore {
  if (config.store === 'gridfs') return new GridFsAttachmentStore(models);
  const s3 = config.s3;
  const client = new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }) });
  return new S3AttachmentStore(client, { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
}

/** The current store of the configuration, as a discriminated value (`s3` always carries its settings once parsed). */
function currentOf(config: AttachmentsConfig): AttachmentStoreConfig {
  return config.store === 's3' && config.s3 !== undefined ? { store: 's3', s3: config.s3 } : { store: 'gridfs' };
}

/**
 * The store `ATTACHMENT_STORE` names and, during a change of store (`ATTACHMENT_STORE_PREVIOUS`, ADR-0072 §4), the `FallbackAttachmentStore` over it and the
 * previous one. The ticketing module and `doctor` build it here, so both probe what the API really uses.
 */
export function attachmentStoreOf(config: AttachmentsConfig, models: TenantModels): ProbedAttachmentStore {
  const current = storeOf(currentOf(config), models);
  return config.previous === undefined ? current : new FallbackAttachmentStore({ current, previous: storeOf(config.previous, models) });
}

/** How the reports name a store: its kind, and the bucket and region of S3. Never a credential. */
export function attachmentStoreLabel(config: AttachmentStoreConfig | AttachmentsConfig): string {
  const store = 'limits' in config ? currentOf(config) : config;
  return store.store === 'gridfs' ? store.store : `${store.store} (${store.s3.bucket}, ${store.s3.region})`;
}
