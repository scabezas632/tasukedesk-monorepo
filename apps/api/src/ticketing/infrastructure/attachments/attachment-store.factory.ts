import { S3Client } from '@aws-sdk/client-s3';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { AttachmentStoreConfig, AttachmentsConfig } from './attachments.config.js';
import { FallbackAttachmentStore } from './fallback-attachment.store.js';
import type { ProbedAttachmentStore } from './fallback-attachment.store.js';
import { GridFsAttachmentStore } from './gridfs-attachment.store.js';
import { S3AttachmentStore } from './s3-attachment.store.js';

/**
 * One store: GridFS in the organization's database, or S3 with the default credential chain of the SDK (IRSA on EKS, no static keys). `attachments
 * copy-store` builds the previous and the current store apart with it.
 */
export function attachmentStoreAt(config: AttachmentStoreConfig, models: TenantModels): ProbedAttachmentStore {
  if (config.store === 'gridfs') return new GridFsAttachmentStore(models);
  const s3 = config.s3;
  const client = new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }) });
  return new S3AttachmentStore(client, { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
}

/** The current store of the configuration, as a discriminated value (`s3` always carries its settings once parsed). */
export function currentStoreConfigOf(config: AttachmentsConfig): AttachmentStoreConfig {
  return config.store === 's3' && config.s3 !== undefined ? { store: 's3', s3: config.s3 } : { store: 'gridfs' };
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

/** The host (and port) of an S3-compatible endpoint, without its scheme or any credentials it embeds. */
function endpointHostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host.toLowerCase();
  } catch {
    return endpoint.replace(/^[a-z]+:\/\//i, '').replace(/^[^@/]*@/, '').replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Which objects a store reaches, as a stable name: `gridfs`, or `s3:<endpoint>/<bucket>/<prefix>` (`aws` for AWS itself). The same parts that tell two stores
 * apart in the configuration (the region is not one); never a credential. What the checkpoints of `attachments copy-store` are keyed by.
 */
export function attachmentStoreIdentity(config: AttachmentStoreConfig): string {
  if (config.store === 'gridfs') return 'gridfs';
  const { endpoint, bucket, prefix } = config.s3;
  return `s3:${endpoint === undefined ? 'aws' : endpointHostOf(endpoint)}/${bucket}/${prefix}`;
}
