import { currentStoreConfigOf, s3ClientOf } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { AttachmentStoreConfig, AttachmentsConfig } from './attachments.config.js';
import { FallbackAttachmentStore } from './fallback-attachment.store.js';
import type { ProbedAttachmentStore } from './fallback-attachment.store.js';
import { GridFsAttachmentStore } from './gridfs-attachment.store.js';
import { S3AttachmentStore } from './s3-attachment.store.js';

export { attachmentStoreIdentity, currentStoreConfigOf } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';

/**
 * One store: GridFS in the organization's database, or S3 with the default credential chain of the SDK (IRSA on EKS, no static keys). `attachments
 * copy-store` builds the previous and the current store apart with it.
 */
export function attachmentStoreAt(config: AttachmentStoreConfig, models: TenantModels): ProbedAttachmentStore {
  if (config.store === 'gridfs') return new GridFsAttachmentStore(models);
  const s3 = config.s3;
  return new S3AttachmentStore(s3ClientOf(s3), { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
}

/**
 * The store `ATTACHMENT_STORE` names and, during a change of store (`ATTACHMENT_STORE_PREVIOUS`, ADR-0072 §4), the `FallbackAttachmentStore` over it and the
 * previous one. The ticketing module and `doctor` build it here, so both probe what the API really uses.
 */
export function attachmentStoreOf(config: AttachmentsConfig, models: TenantModels): ProbedAttachmentStore {
  const current = attachmentStoreAt(currentStoreConfigOf(config), models);
  return config.previous === undefined ? current : new FallbackAttachmentStore({ current, previous: attachmentStoreAt(config.previous, models) });
}

/** How the reports name a store: its kind, and the bucket and region of S3. Never a credential. */
export function attachmentStoreLabel(config: AttachmentStoreConfig | AttachmentsConfig): string {
  const store = 'limits' in config ? currentStoreConfigOf(config) : config;
  return store.store === 'gridfs' ? store.store : `${store.store} (${store.s3.bucket}, ${store.s3.region})`;
}
