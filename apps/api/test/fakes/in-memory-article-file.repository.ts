import type { ArticleCaptions, CaptionsHead } from '../../src/knowledge/domain/article-captions.js';
import type { ArticleCaptionsRepository } from '../../src/knowledge/domain/article-captions.repository.js';
import type { ArticleFile } from '../../src/knowledge/domain/article-file.js';
import type { ArticleFileRepository } from '../../src/knowledge/domain/article-file.repository.js';
import type { ArticleImage } from '../../src/knowledge/domain/article-image.js';
import type { ArticleImageRepository } from '../../src/knowledge/domain/article-image.repository.js';
import type { ArticleVideo } from '../../src/knowledge/domain/article-video.js';
import type { ArticleVideoRepository } from '../../src/knowledge/domain/article-video.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repositories. */
abstract class InMemoryArticleFileRepository<F extends ArticleFile> implements ArticleFileRepository<F> {
  protected readonly rows = new TenantRows<F>();

  /** Whether an article may name the file. */
  protected abstract usable(file: F): boolean;

  add(file: F): Promise<void> {
    this.rows.set(file.id, file);
    return Promise.resolve();
  }

  find(productId: string, id: string): Promise<Option<F>> {
    const row = this.rows.get(canonicalUuid(id) ?? '');
    return Promise.resolve(row === undefined || row.productId !== canonicalUuid(productId) || row.removedAt !== null ? None : Some(row));
  }

  async use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]> {
    const missing: string[] = [];
    for (const id of ids) {
      const found = await this.find(productId, id);
      if (found.isNone() || !this.usable(found.unwrap())) missing.push(id);
      else this.rows.set(found.unwrap().id, { ...found.unwrap(), usedAt: new Date(Math.max(at.getTime(), found.unwrap().usedAt.getTime())) });
    }
    return missing;
  }

  unusedSince(before: Date, limit: number): Promise<readonly F[]> {
    const rows = this.rows.values().filter((row) => row.removedAt === null && row.usedAt < before);
    return Promise.resolve(rows.sort((a, b) => a.usedAt.getTime() - b.usedAt.getTime()).slice(0, limit));
  }

  markRemoved(file: Pick<F, 'id' | 'usedAt'>, at: Date): Promise<boolean> {
    const row = this.rows.get(file.id);
    if (row === undefined || row.removedAt !== null || row.usedAt > file.usedAt) return Promise.resolve(false);
    this.rows.set(row.id, { ...row, removedAt: at });
    return Promise.resolve(true);
  }

  removed(limit: number): Promise<readonly F[]> {
    return Promise.resolve(this.rows.values().filter((row) => row.removedAt !== null).slice(0, limit));
  }

  delete(id: string): Promise<void> {
    this.rows.delete(id);
    return Promise.resolve();
  }

  /** Every row of the organization, those being deleted included. */
  all(): F[] {
    return this.rows.values();
  }
}

export class InMemoryArticleImageRepository extends InMemoryArticleFileRepository<ArticleImage> implements ArticleImageRepository {
  protected override usable(): boolean {
    return true;
  }
}

export class InMemoryArticleCaptionsRepository extends InMemoryArticleFileRepository<ArticleCaptions> implements ArticleCaptionsRepository {
  protected override usable(): boolean {
    return true;
  }

  async heads(productId: string, ids: readonly string[]): Promise<readonly CaptionsHead[]> {
    return (await this.read(productId, ids)).map(({ id, videoId, cues }) => ({ id, videoId, lines: cues.length }));
  }

  async read(productId: string, ids: readonly string[]): Promise<readonly ArticleCaptions[]> {
    const found = await Promise.all([...new Set(ids)].map((id) => this.find(productId, id)));
    return found.flatMap((captions) => (captions.isSome() ? [captions.unwrap()] : []));
  }
}

export class InMemoryArticleVideoRepository extends InMemoryArticleFileRepository<ArticleVideo> implements ArticleVideoRepository {
  protected override usable(video: ArticleVideo): boolean {
    return video.readyAt !== null;
  }

  markReady(id: string, at: Date): Promise<boolean> {
    const row = this.rows.get(id);
    if (row === undefined || row.removedAt !== null) return Promise.resolve(false);
    if (row.readyAt === null) this.rows.set(id, { ...row, readyAt: at });
    return Promise.resolve(true);
  }

  async ready(productId: string, ids: readonly string[]): Promise<readonly ArticleVideo[]> {
    const found = await Promise.all([...new Set(ids)].map((id) => this.find(productId, id)));
    return found.flatMap((video) => (video.isSome() && this.usable(video.unwrap()) ? [video.unwrap()] : []));
  }
}
