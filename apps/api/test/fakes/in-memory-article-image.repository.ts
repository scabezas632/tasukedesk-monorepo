import type { ArticleImage } from '../../src/knowledge/domain/article-image.js';
import type { ArticleImageRepository } from '../../src/knowledge/domain/article-image.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository. */
export class InMemoryArticleImageRepository implements ArticleImageRepository {
  private readonly rows = new TenantRows<ArticleImage>();

  add(image: ArticleImage): Promise<void> {
    this.rows.set(image.id, image);
    return Promise.resolve();
  }

  find(productId: string, id: string): Promise<Option<ArticleImage>> {
    const row = this.rows.get(canonicalUuid(id) ?? '');
    return Promise.resolve(row === undefined || row.productId !== canonicalUuid(productId) || row.removedAt !== null ? None : Some(row));
  }

  async use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]> {
    const missing: string[] = [];
    for (const id of ids) {
      const found = await this.find(productId, id);
      if (found.isNone()) missing.push(id);
      else this.rows.set(found.unwrap().id, { ...found.unwrap(), usedAt: new Date(Math.max(at.getTime(), found.unwrap().usedAt.getTime())) });
    }
    return missing;
  }

  unusedSince(before: Date, limit: number): Promise<readonly ArticleImage[]> {
    const rows = this.rows.values().filter((row) => row.removedAt === null && row.usedAt < before);
    return Promise.resolve(rows.sort((a, b) => a.usedAt.getTime() - b.usedAt.getTime()).slice(0, limit));
  }

  markRemoved(image: Pick<ArticleImage, 'id' | 'usedAt'>, at: Date): Promise<boolean> {
    const row = this.rows.get(image.id);
    if (row === undefined || row.removedAt !== null || row.usedAt > image.usedAt) return Promise.resolve(false);
    this.rows.set(row.id, { ...row, removedAt: at });
    return Promise.resolve(true);
  }

  removed(limit: number): Promise<readonly ArticleImage[]> {
    return Promise.resolve(this.rows.values().filter((row) => row.removedAt !== null).slice(0, limit));
  }

  delete(id: string): Promise<void> {
    this.rows.delete(id);
    return Promise.resolve();
  }

  /** Every row of the organization, those being deleted included. */
  all(): ArticleImage[] {
    return this.rows.values();
  }
}
