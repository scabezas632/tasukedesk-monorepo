import type { TopicArticleReferences } from '../../products/application/ports/topic-article-references.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ArticleRepository } from '../domain/article.repository.js';

/**
 * Implements the products port `TopicArticleReferences` (ADR-0115 §2, ADR-0170 §1): the articles of a product that name a topic, whatever their state. A delete takes the topic out of each
 * through the aggregate and its repository, so every change writes its version and its event in the unit of work it is called in. The versions that were published stay as they were.
 */
export class ArticleTopicReferences implements TopicArticleReferences {
  constructor(private readonly articles: ArticleRepository) {}

  async countNaming(productId: string, topicId: string): Promise<number> {
    return (await this.articles.idsNamingTopic(productId, topicId)).length;
  }

  async forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    for (const id of await this.articles.idsNamingTopic(productId, topicId)) {
      const found = await this.articles.findById(id);
      if (found.isNone()) return Err(new ConcurrencyError('Article', id)); // gone since it was listed: the attempt is decided again
      const article = found.unwrap();
      article.forgetTopic(topicId, ctx);
      const saved = await this.articles.save(article);
      if (saved.isErr()) return saved;
    }
    return Ok(undefined);
  }
}
