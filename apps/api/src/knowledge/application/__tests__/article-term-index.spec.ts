import { describe, expect, it } from 'vitest';
import type { ArticleContent } from '../../domain/article.js';
import { ArticleTermIndex } from '../article-term-index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** ADR-0170 §4: the words of the articles stay in the memory of the API, which has to stay bounded. */
describe('the words of the articles kept in memory', () => {
  const shelf = (texts: Readonly<Record<string, string>>) => {
    const reads: (readonly string[])[] = [];
    const numbers = new Map(Object.keys(texts).map((id) => [id, 1]));
    const publishedContents = (_product: string, ids: readonly string[]) => {
      reads.push(ids);
      return Promise.resolve(ids.map((id) => ({ id, number: numbers.get(id) ?? 1, content: { title: texts[id] ?? '', summary: '', text: '', topicIds: [], language: 'es' } satisfies ArticleContent })));
    };
    return { reads, numbers, publishedContents, heads: (...ids: string[]) => ids.map((id) => ({ id, number: 1 })) };
  };

  it('drops the least recently used first, and reads them again when they are asked for', async () => {
    const world = shelf({ a: 'uno1 dos2', b: 'tres3 cuatro4', c: 'cinco5 seis6' });
    const index = new ArticleTermIndex(world, 4);
    await index.termsOf(PRODUCT, world.heads('a'));
    await index.termsOf(PRODUCT, world.heads('b'));
    await index.termsOf(PRODUCT, world.heads('a')); // used again
    await index.termsOf(PRODUCT, world.heads('c')); // b leaves
    await index.termsOf(PRODUCT, world.heads('a', 'c'));
    expect(world.reads).toEqual([['a'], ['b'], ['c']]);
    expect([...(await index.termsOf(PRODUCT, world.heads('b'))).get('b')?.keys() ?? []]).toEqual(['tres3', 'cuatro4']);
    expect(world.reads.at(-1)).toEqual(['b']);
  });

  it('answers all it was asked for, even more than it keeps, reading them by parts', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `id${i}`);
    const world = shelf(Object.fromEntries(ids.map((id) => [id, `Palabra ${id}`])));
    const found = await new ArticleTermIndex(world, 10).termsOf(PRODUCT, world.heads(...ids));
    expect(found.size).toBe(120);
    expect(world.reads.map((read) => read.length)).toEqual([50, 50, 20]);
  });

  it('leaves out one that was published again in between', async () => {
    const world = shelf({ a: 'uno1' });
    world.numbers.set('a', 2);
    expect((await new ArticleTermIndex(world).termsOf(PRODUCT, world.heads('a'))).size).toBe(0);
  });
});
