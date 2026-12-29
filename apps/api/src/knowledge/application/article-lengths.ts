import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import { minutesOf, wordsIn } from '../domain/article-length.js';
import type { ArticleVideoRepository } from '../domain/article-video.repository.js';
import { numberReadIn } from '../domain/reading-language.js';
import { PublishedTextIndex, textKeyOf } from './published-text-index.js';

/** Some 20 MB: a hundred thousand texts. */
const MAX_KEPT = 100_000;

/** How many minutes an article takes. */
export type MinutesOfArticle = (article: Pick<SuggestableArticle, 'id'>) => number;
/** What a course, a section or a path takes: what each article in it does (ADR-0178 §1). */
export const totalMinutes = <T>(items: readonly T[], minutes: (item: T) => number): number => items.reduce((total, item) => total + minutes(item), 0);

/** ADR-0178 §1: how long the published articles take, worked out and never stored. Its caller has read which ones may be seen. */
export class ArticleLengths {
  private readonly texts: PublishedTextIndex<number>;

  constructor(
    articles: Pick<ArticleRepository, 'publishedContents'>,
    private readonly videos: { readonly ready: (...asked: Parameters<ArticleVideoRepository['ready']>) => Promise<ReadonlyArray<{ readonly id: string; readonly duration: number }>> },
  ) {
    this.texts = new PublishedTextIndex(articles, { read: ({ text }) => wordsIn(text), sizeOf: () => 1, max: MAX_KEPT });
  }

  /** Each in the language it is told in, with the video it has now, which is one for all of them. `productIds`: those the articles are of. One that is published again meanwhile takes a minute until it is asked for again. */
  async minutesOf(productIds: readonly string[], articles: ReadonlyArray<Pick<SuggestableArticle, 'id' | 'number' | 'language' | 'translations' | 'video'>>): Promise<MinutesOfArticle> {
    const asked = articles.map((article) => ({ id: article.id, number: numberReadIn(article), videoId: article.video?.id }));
    const words = await this.texts.find(productIds, asked);
    const videoIds = [...new Set(asked.flatMap(({ videoId }) => videoId ?? []))];
    const shown = videoIds.length === 0 ? [] : (await Promise.all(productIds.map((productId) => this.videos.ready(productId, videoIds)))).flat();
    const durations = new Map(shown.map(({ id, duration }) => [id, duration]));
    const minutes = new Map(
      asked.flatMap((text) => {
        const written = words.get(textKeyOf(text));
        return written === undefined ? [] : [[text.id, minutesOf(written, text.videoId === undefined ? 0 : durations.get(text.videoId))] as const];
      }),
    );
    return ({ id }) => minutes.get(id) ?? 1;
  }
}
