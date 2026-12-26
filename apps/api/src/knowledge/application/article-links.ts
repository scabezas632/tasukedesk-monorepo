import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { articleUrl } from '../domain/academy-page.js';
import { articlesForReply } from '../domain/article-links.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { distanceTo, distancesFrom } from '../domain/topic-shelves.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleSearch } from './ports/article-search.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface ArticleLinksQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  /** What the agent looks for. Left blank, what the product publishes. */
  readonly text: string;
  /** That of the ticket being answered. */
  readonly topicId: string | null;
}

/** What an article is called in a language. */
interface TitledIn {
  readonly language: ArticleLanguage;
  readonly title: string;
  readonly summary: string;
}

export interface ArticleLink extends TitledIn {
  readonly id: string;
  /** In the other languages it is published in: the agent chooses which one the title is in (ADR-0172 §7). */
  readonly translations: readonly TitledIn[];
  /** Opens it in the academy of the product, for each customer in their language. */
  readonly url: string;
  /** It is about the topic asked for, or about one that contains it. */
  readonly matchesTopic: boolean;
}

const titledIn = ({ language, title, summary }: TitledIn): TitledIn => ({ language, title, summary });

/**
 * ADR-0170 §4, §8, «Insertar artículo»: the articles whoever answers a ticket of the product may link, each with the address that opens it for the customer. None while the product has no
 * page for its academy or is off, since the link would open nothing. It knows no ticket: the panel says its topic.
 */
export class ListArticleLinks {
  constructor(
    private readonly deps: {
      readonly articles: Pick<ArticleRepository, 'listPublished'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
      readonly products: KnowledgeProductDirectory;
      readonly topics: KnowledgeTopicDirectory;
      readonly search: Pick<ArticleSearch, 'find'>;
      readonly policy: KnowledgeAccessPolicy;
      readonly clock: Clock;
    },
  ) {}

  async execute({ actor, productId: named, text, topicId: asked }: ArticleLinksQuery): Promise<Result<readonly ArticleLink[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(named) ?? named;
    if (!this.deps.policy.allows(actor, productId, 'READER')) return Err(new ArticleNotAllowedError());
    const [settings, [product]] = await Promise.all([this.deps.settings.of(productId), this.deps.products.findMany([productId])]);
    const { academyUrl } = settings.values;
    if (academyUrl === null || product?.active !== true) return Ok([]);
    const [topicId, words, at] = [asked ?? undefined, text.trim(), this.deps.clock.now()];
    const topics = topicId === undefined ? [] : await this.deps.topics.topicsOf(productId);
    const linked = async () => {
      if (words === '') return articlesForReply({ articles: await this.deps.articles.listPublished(productId), topics, topicId, at });
      const distances = distancesFrom(topicId, topics);
      return (await this.deps.search.find({ productIds: [productId], text: words, at })).map((article) => ({ article, matchesTopic: distanceTo(article, distances) < Infinity }));
    };
    return Ok((await linked()).map(({ article: { translations, ...original }, matchesTopic }) => ({ id: original.id, ...titledIn(original), translations: translations.map(titledIn), url: articleUrl(academyUrl, original.id), matchesTopic })));
  }
}
