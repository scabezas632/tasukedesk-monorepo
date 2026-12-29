import { articleVideosOf, parseArticleMarkdown, toArticlePlainText } from '@tasuke/contracts/article-markdown';

/** ADR-0178 §1: a calm pace, for a text that is followed step by step. */
const WORDS_PER_MINUTE = 200;

/** What takes time in a text. */
export interface ArticleReading {
  readonly words: number;
  /** Each once. */
  readonly videoIds: readonly string[];
}

/** The words of an image are for who cannot see it. A text that does not parse has nothing to count: a list is not left without all the others for it. */
export function readingOf(text: string): ArticleReading {
  const parsed = parseArticleMarkdown(text);
  if (!parsed.ok) return { words: 0, videoIds: [] };
  return { words: toArticlePlainText(parsed.document, { images: false }).match(/[\p{L}\p{N}\p{M}]+/gu)?.length ?? 0, videoIds: articleVideosOf(parsed.document) };
}

/** Whole minutes, never less than one. `durations`: how long each video lasts, in seconds; one that is gone lasts nothing. */
export const minutesOf = ({ words, videoIds }: ArticleReading, durations: ReadonlyMap<string, number>): number =>
  Math.max(1, Math.round(words / WORDS_PER_MINUTE + videoIds.reduce((seconds, id) => seconds + (durations.get(id) ?? 0), 0) / 60));
