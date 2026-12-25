import type { IndicatorPeriod } from './article-reading.store.js';

/** How many times each article was shown to somebody writing a request (ADR-0170 §4), in the organization of the context: a count by article and hour, that says nothing of whom. */
export interface ArticleShowingStore {
  /** Each of these articles was shown once more. `id` names its count when it is the first of the hour. */
  add(showing: { readonly productId: string; readonly at: Date; readonly articles: ReadonlyArray<{ readonly id: string; readonly articleId: string }> }): Promise<void>;
  /** How many times each article of the product was shown in the hours that start in the period; one that was not is not named. */
  countByArticle(productId: string, period: IndicatorPeriod): Promise<ReadonlyMap<string, number>>;
}
