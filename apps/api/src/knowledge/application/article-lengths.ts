import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { minutesOf, readingOf } from '../domain/article-length.js';
import type { ArticleReading } from '../domain/article-length.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { numberReadIn } from '../domain/reading-language.js';
import { PublishedTextIndex, textKeyOf } from './published-text-index.js';

/** Some 20 MB: a hundred thousand texts and videos. */
const MAX_KEPT = 100_000;

/** How many minutes an article takes. */
export type MinutesOfArticle = (article: Pick<SuggestableArticle, 'id'>) => number;
/** What a course, a section or a path takes: what each article in it does (ADR-0178 §1). */
export const totalMinutes = <T>(items: readonly T[], minutes: (item: T) => number): number => items.reduce((total, item) => total + minutes(item), 0);

/** ADR-0178 §1: how long the published articles take, worked out and never stored. Its caller has read which ones may be seen. */
export class ArticleLengths {
  private readonly texts: PublishedTextIndex<ArticleReading>;

  constructor(
    articles: Pick<ArticleRepository, 'publishedContents'>,
    private readonly videos: { readonly ready: (...asked: Parameters<ArticleVideoRepository['ready']>) => Promise<ReadonlyArray<{ readonly id: string; readonly duration: number }>> },
  ) {
    this.texts = new PublishedTextIndex(articles, { read: ({ text }) => readingOf(text), sizeOf: ({ videoIds }) => 1 + videoIds.length, max: MAX_KEPT });
  }

  /** Each in the language it is told in. `productIds`: those the articles are of. One that is published again meanwhile takes a minute until it is asked for again. */
  async minutesOf(productIds: readonly string[], articles: ReadonlyArray<Pick<SuggestableArticle, 'id' | 'number' | 'language' | 'translations'>>): Promise<MinutesOfArticle> {
    const asked = articles.map((article) => ({ id: article.id, number: numberReadIn(article) }));
    const readings = await this.texts.find(productIds, asked);
    const videoIds = [...new Set([...readings.values()].flatMap((reading) => reading.videoIds))];
    const shown = videoIds.length === 0 ? [] : (await Promise.all(productIds.map((productId) => this.videos.ready(productId, videoIds)))).flat();
    const durations = new Map(shown.map(({ id, duration }) => [id, duration]));
    const minutes = new Map(
      asked.flatMap((text) => {
        const reading = readings.get(textKeyOf(text));
        return reading === undefined ? [] : [[text.id, minutesOf(reading, durations)] as const];
      }),
    );
    return ({ id }) => minutes.get(id) ?? 1;
  }
}
