import { currentStoreConfigOf, s3ClientOf } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { AttachmentStoreConfig, StoreSelection } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { ArticleImageStore } from '../../application/ports/article-images.js';
import { FallbackArticleImageStore } from './fallback-article-image.store.js';
import { GridFsArticleImageStore } from './gridfs-article-image.store.js';
import { S3ArticleImageStore } from './s3-article-image.store.js';

/** One store, on its own: the copy between stores needs each apart. */
export function articleImageStoreAt(config: AttachmentStoreConfig, models: TenantModels): ArticleImageStore {
  if (config.store === 'gridfs') return new GridFsArticleImageStore(models);
  const { bucket, prefix, kmsKeyId } = config.s3;
  return new S3ArticleImageStore(s3ClientOf(config.s3), { bucket, prefix, ...(kmsKeyId === undefined ? {} : { kmsKeyId }) });
}

/** The store `ATTACHMENT_STORE` names and, during a change of store, the previous one behind it. */
export function articleImageStoreOf(config: StoreSelection, models: TenantModels): ArticleImageStore {
  const current = articleImageStoreAt(currentStoreConfigOf(config), models);
  return config.previous === undefined ? current : new FallbackArticleImageStore({ current, previous: articleImageStoreAt(config.previous, models) });
}
