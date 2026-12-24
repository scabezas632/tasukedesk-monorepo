import type { ArticleImageContent, ArticleImageStore } from '../../src/knowledge/application/ports/article-images.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** The bytes of the images in memory. `failPuts` / `failDeletes` make `put` / `delete` throw, as a store that is down would; the id of an image, only for that one. */
export class InMemoryArticleImageStore implements ArticleImageStore {
  private readonly images = new Map<string, Uint8Array>();
  failPuts = false;
  failDeletes: boolean | string = false;

  put(tenantId: TenantId, imageId: string, bytes: Uint8Array): Promise<void> {
    if (this.failPuts) return Promise.reject(new Error('article image store unavailable'));
    this.images.set(keyOf(tenantId, imageId), new Uint8Array(bytes));
    return Promise.resolve();
  }

  open(tenantId: TenantId, imageId: string): Promise<Option<ArticleImageContent>> {
    const bytes = this.images.get(keyOf(tenantId, imageId));
    return Promise.resolve(bytes === undefined ? None : Some({ size: bytes.length, content: chunksOf(bytes) }));
  }

  delete(tenantId: TenantId, imageId: string): Promise<void> {
    if (this.failDeletes === true || this.failDeletes === imageId) return Promise.reject(new Error('article image store unavailable'));
    this.images.delete(keyOf(tenantId, imageId));
    return Promise.resolve();
  }

  /** `tenant/image` of every image kept, sorted. */
  keys(): string[] {
    return [...this.images.keys()].sort();
  }
}

const keyOf = (tenantId: TenantId, imageId: string): string => `${tenantId}/${canonicalUuid(imageId) ?? 'not-an-id'}`;

async function* chunksOf(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(bytes);
}
