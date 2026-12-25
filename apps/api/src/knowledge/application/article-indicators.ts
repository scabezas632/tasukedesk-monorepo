import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ReadingTally } from '../domain/article-reading.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { offeringTo } from './customer-articles.js';
import type { CustomerArticlesDeps, CustomerQuery } from './customer-articles.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleReadingStore, IndicatorPeriod } from './ports/article-reading.store.js';
import type { ArticleShowingStore } from './ports/article-showing.store.js';

/**
 * ADR-0170 §4: the widget showed these articles to somebody writing a request. Only a count is kept, never whose. What they could not have been shown is not counted, and is no error: it
 * answers nothing to anybody.
 */
export class CountShownArticles {
  constructor(private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers' | 'settings' | 'clock'> & { readonly showings: Pick<ArticleShowingStore, 'add'>; readonly ids: IdGenerator }) {}

  async execute({ articleIds, ...query }: CustomerQuery & { readonly articleIds: readonly string[] }): Promise<void> {
    const source = await offeringTo(this.deps, query);
    if (source.isNone()) return;
    const { productId } = source.unwrap();
    const asked = new Set(articleIds.map((articleId) => canonicalUuid(articleId)));
    const shown = (await this.deps.articles.listPublished(productId)).filter(({ id }) => asked.has(id));
    await this.deps.showings.add({ productId, at: this.deps.clock.now(), articles: shown.map(({ id }) => ({ id: this.deps.ids.next(), articleId: id })) });
  }
}

export interface ArticleTally extends ReadingTally {
  /** How many requests being written it was shown in. */
  readonly shown: number;
}

export interface ArticleIndicators {
  /** Whether the widget offers the articles of the product now. */
  readonly suggestsArticles: boolean;
  /** `tickets` counts each one once, whatever was read before it. */
  readonly totals: ArticleTally;
  /** The most shown first. Every article the customers read, and of the rest those that had something to count. */
  readonly items: ReadonlyArray<ArticleTally & { readonly articleId: string; readonly title: string; readonly published: boolean; readonly topicIds: readonly string[] }>;
}

const NOTHING: ReadingTally = { opened: 0, resolved: 0, unresolved: 0, tickets: 0 };

/** ADR-0170 §3, §4: how the articles offered before a ticket did in a period, for who publishes them. */
export class GetArticleIndicators {
  constructor(
    private readonly deps: {
      readonly articles: Pick<ArticleRepository, 'listByProduct'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
      readonly readings: Pick<ArticleReadingStore, 'tallyOf'>;
      readonly showings: Pick<ArticleShowingStore, 'countByArticle'>;
      readonly policy: KnowledgeAccessPolicy;
    },
  ) {}

  async execute({ actor, from, to, ...query }: IndicatorPeriod & { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ArticleIndicators, ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const period = { from, to };
    const [articles, shown, read, { suggestsArticles }] = await Promise.all([
      this.deps.articles.listByProduct(productId),
      this.deps.showings.countByArticle(productId, period),
      this.deps.readings.tallyOf(productId, period),
      this.deps.settings.of(productId),
    ]);
    const items = articles
      .map(({ id, draft, published }) => ({ articleId: id, title: (published?.content ?? draft)?.title ?? '', published: published !== null, topicIds: published?.content.topicIds ?? [], shown: shown.get(id) ?? 0, ...(read.articles.get(id) ?? NOTHING) }))
      .filter((item) => item.published || item.shown + item.opened > 0)
      .sort((a, b) => b.shown - a.shown || b.opened - a.opened);
    const sum = (count: Exclude<keyof ArticleTally, 'tickets'>): number => items.reduce((total, item) => total + item[count], 0);
    return Ok({ suggestsArticles, totals: { shown: sum('shown'), opened: sum('opened'), resolved: sum('resolved'), unresolved: sum('unresolved'), tickets: read.tickets }, items });
  }
}
