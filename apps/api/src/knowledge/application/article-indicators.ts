import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { improvementSignsOf } from '../domain/article-improvement.js';
import type { ImprovementSign } from '../domain/article-improvement.js';
import type { AnswerTally, ReadingTally } from '../domain/article-reading.js';
import { reviewStateOf } from '../domain/article-review.js';
import type { ReviewDay } from '../domain/article-review.js';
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
  readonly items: ReadonlyArray<
    ArticleTally & {
      readonly articleId: string;
      readonly title: string;
      readonly published: boolean;
      readonly topicIds: readonly string[];
      /** `null` while it is not published. */
      readonly reviewOn: ReviewDay | null;
      /** Why it is «por mejorar», judged today whatever the period; none when it needs nothing. */
      readonly improve: readonly ImprovementSign[];
    }
  >;
}

const NONE: AnswerTally = { opened: 0, resolved: 0, unresolved: 0 };
const NOTHING: ReadingTally = { ...NONE, tickets: 0, academy: NONE };

const sumOf = (tallies: readonly AnswerTally[]): AnswerTally =>
  tallies.reduce((sum, { opened, resolved, unresolved }) => ({ opened: sum.opened + opened, resolved: sum.resolved + resolved, unresolved: sum.unresolved + unresolved }), NONE);

/** ADR-0170 §3, §4: how the articles did in a period, those offered before a ticket and those read in the academy, for who publishes them. */
export class GetArticleIndicators {
  constructor(
    private readonly deps: {
      readonly articles: Pick<ArticleRepository, 'listByProduct'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
      readonly readings: Pick<ArticleReadingStore, 'tallyOf'>;
      readonly showings: Pick<ArticleShowingStore, 'countByArticle'>;
      readonly policy: KnowledgeAccessPolicy;
      readonly clock: Clock;
    },
  ) {}

  async execute({ actor, from, to, ...query }: IndicatorPeriod & { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ArticleIndicators, ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const period = { from, to };
    const [articles, shown, read, settings] = await Promise.all([
      this.deps.articles.listByProduct(productId),
      this.deps.showings.countByArticle(productId, period),
      this.deps.readings.tallyOf(productId, period),
      this.deps.settings.of(productId),
    ]);
    const { suggestsArticles } = settings.values;
    const now = this.deps.clock.now();
    const items = articles
      .map(({ id, draft, published, reviewOn }) => {
        const tally = read.articles.get(id) ?? NOTHING;
        const improve = improvementSignsOf(tally, reviewOn === null ? null : reviewStateOf(reviewOn, now));
        return { articleId: id, title: (published?.content ?? draft)?.title ?? '', published: published !== null, topicIds: published?.content.topicIds ?? [], shown: shown.get(id) ?? 0, ...tally, reviewOn, improve };
      })
      .filter((item) => item.published || item.shown + item.opened + item.academy.opened > 0)
      .sort((a, b) => b.shown - a.shown || b.opened - a.opened || b.academy.opened - a.academy.opened);
    const shownInAll = items.reduce((total, item) => total + item.shown, 0);
    return Ok({ suggestsArticles, totals: { shown: shownInAll, ...sumOf(items), tickets: read.tickets, academy: sumOf(items.map(({ academy }) => academy)) }, items });
  }
}
