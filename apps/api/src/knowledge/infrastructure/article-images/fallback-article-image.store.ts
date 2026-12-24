import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ArticleImageContent, ArticleImageStore } from '../../application/ports/article-images.js';

/**
 * The images of the articles during a change of store (`ATTACHMENT_STORE_PREVIOUS`, ADR-0072 §4), as `FallbackAttachmentStore` does for the attachments: written to the current store only,
 * read from the previous one while `attachments copy-store` has not copied them, and deleted from both, so nothing deleted comes back.
 */
export class FallbackArticleImageStore implements ArticleImageStore {
  constructor(private readonly stores: { readonly current: ArticleImageStore; readonly previous: ArticleImageStore }) {}

  put(tenantId: TenantId, imageId: string, bytes: Uint8Array): Promise<void> {
    return this.stores.current.put(tenantId, imageId, bytes);
  }

  async open(tenantId: TenantId, imageId: string): Promise<Option<ArticleImageContent>> {
    const current = await this.stores.current.open(tenantId, imageId);
    return current.isSome() ? current : this.stores.previous.open(tenantId, imageId);
  }

  async delete(tenantId: TenantId, imageId: string): Promise<void> {
    await Promise.all([this.stores.current.delete(tenantId, imageId), this.stores.previous.delete(tenantId, imageId)]);
  }
}
