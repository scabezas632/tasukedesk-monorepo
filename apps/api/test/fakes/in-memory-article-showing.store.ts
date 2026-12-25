import type { ArticleShowingStore } from '../../src/knowledge/application/ports/article-showing.store.js';
import { hourOf } from '../../src/knowledge/domain/article-reading.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

interface Row {
  readonly id: string;
  readonly productId: string;
  readonly articleId: string;
  readonly hour: Date;
  readonly shown: number;
}

/** Same contract as the Mongo store. */
export class InMemoryArticleShowingStore implements ArticleShowingStore {
  private readonly rows = new TenantRows<Row>();

  add({ productId, at, articles }: Parameters<ArticleShowingStore['add']>[0]): Promise<void> {
    const hour = hourOf(at);
    for (const { id, articleId } of articles) {
      const row = this.rows.values().find((kept) => kept.productId === productId && kept.articleId === articleId && kept.hour.getTime() === hour.getTime()) ?? { id, productId, articleId, hour, shown: 0 };
      this.rows.set(row.id, { ...row, shown: row.shown + 1 });
    }
    return Promise.resolve();
  }

  countByArticle(productId: string, { from, to }: Parameters<ArticleShowingStore['countByArticle']>[1]): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const row of this.rows.values()) {
      if (row.productId === productId && row.hour >= from && row.hour < to) counts.set(row.articleId, (counts.get(row.articleId) ?? 0) + row.shown);
    }
    return Promise.resolve(counts);
  }
}
