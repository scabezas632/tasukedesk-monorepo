import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleImageNotFoundError } from '../domain/article-image.errors.js';
import { suggestArticles, termsOf } from '../domain/article-suggestions.js';
import { ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleContent, ArticleLanguage } from '../domain/article.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { ReadArticleImage } from './article-images.js';
import type { ArticleTermIndex } from './article-term-index.js';
import type { ArticleImageContent } from './ports/article-images.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

export interface CustomerArticlesDeps {
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
  readonly customers: KnowledgeCustomerSource;
  readonly topics: KnowledgeTopicDirectory;
  readonly terms: Pick<ArticleTermIndex, 'termsOf'>;
  readonly clock: Clock;
}

export interface CustomerQuery {
  readonly actor: ActorRef;
  /** The caller's text: the alias chosen in the widget of a group (ADR-0116 §9). */
  readonly aliasId?: string | undefined;
}

/** The product whose articles the customer is offered. None while it has the suggestions off: in this stage the form is the only place where a customer meets them. */
export async function offeringTo(deps: Pick<CustomerArticlesDeps, 'customers' | 'settings'>, { actor, aliasId }: CustomerQuery): ReturnType<KnowledgeCustomerSource['sourceOf']> {
  const source = await deps.customers.sourceOf(actor, aliasId);
  return source.isSome() && (await deps.settings.of(source.unwrap().productId)).suggestsArticles ? source : None;
}

export interface SuggestArticlesQuery extends CustomerQuery {
  /** The caller's text: the topic chosen in the form. */
  readonly topicId?: string | undefined;
  /** What the customer has written so far and has not sent. It goes no further than this use case: never into a store, an event, an error, a log or a trace. */
  readonly text?: string | undefined;
  /** That of the form. */
  readonly language?: ArticleLanguage | undefined;
}

export interface ArticleSuggestion {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly language: ArticleLanguage;
}

/** ADR-0170 §4: at most three articles for the request a customer is writing. It answers nothing, never an error, to whoever gets none. */
export class SuggestArticles {
  constructor(private readonly deps: CustomerArticlesDeps) {}

  async execute(query: SuggestArticlesQuery): Promise<readonly ArticleSuggestion[]> {
    const source = await offeringTo(this.deps, query);
    if (source.isNone()) return [];
    const { productId, topicId: aliasTopicId } = source.unwrap();
    const topicId = query.topicId === undefined ? aliasTopicId : canonicalUuid(query.topicId);
    const [articles, topics] = await Promise.all([this.deps.articles.listPublished(productId), this.deps.topics.topicsOf(productId)]);
    const terms = termsOf(query.text ?? '');
    const said = terms.length === 0 ? undefined : await this.deps.terms.termsOf(productId, articles);
    return suggestArticles({ articles, topics, topicId, terms, articleTerms: (id) => said?.get(id), language: query.language, at: this.deps.clock.now() }).map(({ id, title, summary, language }) => ({ id, title, summary, language }));
  }
}

export type CustomerArticle = Pick<ArticleContent, 'title' | 'summary' | 'text' | 'language'> & { readonly id: string };

/** ADR-0170 §2, §3: what is published of an article, also after its review passed. Any other case is the same not found, so nobody learns that somebody is writing one. */
export class GetCustomerArticle {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers' | 'settings'>) {}

  async execute({ articleId, ...query }: CustomerQuery & { readonly articleId: string }): Promise<Result<CustomerArticle, ArticleNotFoundError>> {
    const source = await offeringTo(this.deps, query);
    const published = source.isSome() ? await this.publishedOf(source.unwrap().productId, articleId) : None;
    return published.isSome() ? Ok(published.unwrap()) : Err(new ArticleNotFoundError());
  }

  private async publishedOf(productId: string, articleId: string): Promise<Option<CustomerArticle>> {
    const found = await this.deps.articles.findById(articleId);
    const article = found.isSome() && found.unwrap().productId === productId ? found.unwrap() : undefined;
    const content = article?.published?.content;
    if (article === undefined || content === undefined) return None;
    const { title, summary, text, language } = content;
    return Some({ id: article.id, title, summary, text, language });
  }
}

/** ADR-0170 §2: the images of what they read. */
export class ReadCustomerArticleImage {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'customers' | 'settings'> & { readonly images: Pick<ReadArticleImage, 'published'> }) {}

  async execute({ imageId, ...query }: CustomerQuery & { readonly imageId: string }): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    const source = await offeringTo(this.deps, query);
    return source.isSome() ? this.deps.images.published(query.actor.tenantId, source.unwrap().productId, imageId) : Err(new ArticleImageNotFoundError());
  }
}
