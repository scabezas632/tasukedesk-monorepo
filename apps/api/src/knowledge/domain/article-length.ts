import { parseArticleMarkdown, toArticlePlainText } from '@tasuke/contracts/article-markdown';

/** ADR-0178 §1: a calm pace, for a text that is followed step by step. */
const WORDS_PER_MINUTE = 200;

/** The words of an image are for who cannot see it. A text that does not parse has nothing to count: a list is not left without all the others for it. */
export function wordsIn(text: string): number {
  const parsed = parseArticleMarkdown(text);
  return parsed.ok ? (toArticlePlainText(parsed.document, { images: false }).match(/[\p{L}\p{N}\p{M}]+/gu)?.length ?? 0) : 0;
}

/** Whole minutes, never less than one. `seconds`: how long its video lasts, if it has one. */
export const minutesOf = (words: number, seconds = 0): number => Math.max(1, Math.round(words / WORDS_PER_MINUTE + seconds / 60));
