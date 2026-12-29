import type { ArticleRepository, PublishedText } from '../domain/article.repository.js';

/** How many texts are read and worked out at a time, so that a large product never holds the process for long. */
const TEXTS_AT_ONCE = 50;

/** Which publication of which article. No two texts of an article have the same number, whatever their languages. */
export type PublishedTextId = Pick<PublishedText, 'id' | 'number'>;
export const textKeyOf = ({ id, number }: PublishedTextId): string => `${id}/${number}`;

/**
 * What is worked out of the published texts, in the memory of the API. What an article says never changes under the same publication, so nothing has to be told when one is published again,
 * archived or deleted: its text stops being asked for, and the least recently used leave first.
 */
export class PublishedTextIndex<T> {
  /** In order of use, the last used at the end. */
  private readonly kept = new Map<string, T>();
  private size = 0;

  constructor(
    private readonly articles: Pick<ArticleRepository, 'publishedContents'>,
    private readonly keeping: { readonly read: (content: PublishedText['content']) => T; readonly sizeOf: (value: T) => number; readonly max: number },
  ) {}

  /** By `textKeyOf`. A text that is published again meanwhile is left out. `productIds`: those the articles are of. */
  async find(productIds: readonly string[], texts: readonly PublishedTextId[]): Promise<ReadonlyMap<string, T>> {
    const found = new Map<string, T>();
    const missing = new Map<string, string>();
    for (const text of texts) {
      const key = textKeyOf(text);
      const value = this.kept.get(key);
      if (value === undefined) {
        missing.set(key, text.id);
        continue;
      }
      this.kept.delete(key);
      this.kept.set(key, value);
      found.set(key, value);
    }
    for (const productId of productIds) {
      const ids = [...new Set([...missing].filter(([key]) => !found.has(key)).map(([, id]) => id))];
      for (let from = 0; from < ids.length; from += TEXTS_AT_ONCE) {
        for (const { content, ...text } of await this.articles.publishedContents(productId, ids.slice(from, from + TEXTS_AT_ONCE))) {
          const key = textKeyOf(text);
          const kept = this.kept.get(key); // the one of its languages that did not change, or one that somebody who asked at once has read already
          const value = kept ?? this.keeping.read(content);
          if (kept === undefined) this.keep(key, value);
          if (missing.has(key)) found.set(key, value);
        }
      }
    }
    return found;
  }

  private keep(key: string, value: T): void {
    const { sizeOf, max } = this.keeping;
    const before = this.kept.get(key);
    this.size += sizeOf(value) - (before === undefined ? 0 : sizeOf(before));
    this.kept.delete(key);
    this.kept.set(key, value);
    for (const [oldest, one] of this.kept) {
      if (this.size <= max) return;
      this.kept.delete(oldest);
      this.size -= sizeOf(one);
    }
  }
}
