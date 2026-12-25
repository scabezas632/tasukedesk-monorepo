import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleShowingStore } from '../../application/ports/article-showing.store.js';
import { hourOf } from '../../domain/article-reading.js';
import type { ArticleShowingDoc } from './article-showing.schema.js';

/** `article_showings` (ADR-0170 §4) behind the tenant chokepoint. */
export class MongoArticleShowingStore implements ArticleShowingStore {
  constructor(private readonly showings: TenantScopedCollection<ArticleShowingDoc>) {}

  /** The filter is the whole unique key, so the server tries again an upsert that lost the race to be the first of its hour. */
  async add({ productId, at, articles }: Parameters<ArticleShowingStore['add']>[0]): Promise<void> {
    const key = { productId: toBinary(productId), hour: hourOf(at) };
    await Promise.all(articles.map(({ id, articleId }) => this.showings.updateOne({ ...key, articleId: toBinary(articleId) }, { $inc: { shown: 1 }, $setOnInsert: { _id: toBinary(id) } }, { upsert: true })));
  }

  async countByArticle(productId: string, { from, to }: Parameters<ArticleShowingStore['countByArticle']>[1]): Promise<ReadonlyMap<string, number>> {
    const rows = await this.showings.driver.aggregate<{ _id: Binary; shown: number }>({ productId: toBinary(productId), hour: { $gte: from, $lt: to } }, [{ $group: { _id: '$articleId', shown: { $sum: '$shown' } } }]);
    return new Map(rows.map(({ _id, shown }) => [fromBinary(_id), shown]));
  }
}
