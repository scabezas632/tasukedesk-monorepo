import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleEditingStore } from '../../application/ports/article-editing.store.js';
import type { ArticleLanguage } from '../../domain/article.js';
import type { ArticleEditorDoc } from './article.schema.js';

/** `article_editors`: one row per article and agent, in the database because the replicas of the API share it, removed by its TTL index. */
export class MongoArticleEditingStore implements ArticleEditingStore {
  constructor(private readonly editors: TenantScopedCollection<ArticleEditorDoc>) {}

  async mark({ articleId, productId, agentId, language, until }: Parameters<ArticleEditingStore['mark']>[0]): Promise<void> {
    await this.editors.updateOne({ articleId: toBinary(articleId), agentId: toBinary(agentId) }, { $set: { until, language }, $setOnInsert: { productId: toBinary(productId) } }, { upsert: true });
  }

  async clear(articleId: string, agentId: string): Promise<void> {
    const [article, agent] = [canonicalUuid(articleId), canonicalUuid(agentId)];
    if (article !== undefined && agent !== undefined) await this.editors.deleteOne({ articleId: toBinary(article), agentId: toBinary(agent) });
  }

  async editorsOf(articleId: string, language: ArticleLanguage | null, now: Date): Promise<readonly string[]> {
    const article = canonicalUuid(articleId);
    if (article === undefined) return [];
    const docs = await this.editors.find({ articleId: toBinary(article), language, until: { $gt: now } }, { sort: { agentId: 1 } });
    return docs.map((doc) => fromBinary(doc.agentId));
  }
}
