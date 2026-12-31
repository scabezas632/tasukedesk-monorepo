import { describe, expect, it } from 'vitest';
import { ArticleTermIndex } from '../article-term-index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** ADR-0170 §4: the words of the articles stay in the memory of the API, which has to stay bounded. */
describe('the words of the articles kept in memory', () => {
  const shelf = (texts: Readonly<Record<string, string>>) => {
    const reads: (readonly string[])[] = [];
    const numbers = new Map(Object.keys(texts).map((id) => [id, 1]));
    const publishedContents = (_product: string, ids: readonly string[]) => {
      reads.push(ids);
      return Promise.resolve(ids.map((id) => ({ id, number: numbers.get(id) ?? 1, language: 'es' as const, content: { title: texts[id] ?? '', summary: '', text: '', captionsId: null } })));
    };
    return { reads, numbers, publishedContents, heads: (...ids: string[]) => ids.map((id) => ({ id, number: 1, language: 'es' as const, title: '', summary: '', translations: [] })) };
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
    expect([...(await index.termsOf(PRODUCT, world.heads('b')))('b', 'es')?.keys() ?? []]).toEqual(['tres3', 'cuatro4']);
    expect(world.reads.at(-1)).toEqual(['b']);
  });

  it('answers all it was asked for, even more than it keeps, reading them by parts', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `id${i}`);
    const world = shelf(Object.fromEntries(ids.map((id) => [id, `Palabra ${id}`])));
    const found = await new ArticleTermIndex(world, 10).termsOf(PRODUCT, world.heads(...ids));
    expect(ids.filter((id) => found(id, 'es') !== undefined)).toHaveLength(120);
    expect(world.reads.map((read) => read.length)).toEqual([50, 50, 20]);
  });

  it('keeps the words of each language apart, and reads again only the one that changed (ADR-0172 §9)', async () => {
    const reads: string[] = [];
    const says: Record<number, string> = { 1: 'hola mundo', 2: 'green world', 3: 'green again' };
    let english = 2;
    const text = (number: number, language: 'es' | 'en') => ({ id: 'a', number, language, content: { title: says[number] ?? '', summary: '', text: '', captionsId: null } });
    const publishedContents = (_product: string, ids: readonly string[]) => (reads.push(...ids), Promise.resolve([text(1, 'es'), text(english, 'en')]));
    const heads = () => [{ id: 'a', number: 1, language: 'es' as const, title: '', summary: '', translations: [{ language: 'en' as const, number: english, mattersSince: 0, title: '', summary: '' }] }];
    const index = new ArticleTermIndex({ publishedContents });
    const said = await index.termsOf(PRODUCT, heads());
    expect([[...(said('a', 'es')?.keys() ?? [])], [...(said('a', 'en')?.keys() ?? [])]]).toEqual([['mund'], ['green', 'world']]);
    await index.termsOf(PRODUCT, heads());
    expect(reads).toEqual(['a']);
    english = 3;
    const again = await index.termsOf(PRODUCT, heads());
    expect([[...(again('a', 'es')?.keys() ?? [])], [...(again('a', 'en')?.keys() ?? [])], reads]).toEqual([['mund'], ['green', 'again'], ['a', 'a']]);
  });

  it('gives its words to everyone who asks at once, before anybody kept them', async () => {
    const world = shelf({ a: 'uno1' });
    const index = new ArticleTermIndex(world);
    const both = await Promise.all([index.termsOf(PRODUCT, world.heads('a')), index.termsOf(PRODUCT, world.heads('a'))]);
    expect(both.map((said) => [...(said('a', 'es')?.keys() ?? [])])).toEqual([['uno1'], ['uno1']]);
  });

  it('leaves out one that was published again in between', async () => {
    const world = shelf({ a: 'uno1' });
    world.numbers.set('a', 2);
    expect((await new ArticleTermIndex(world).termsOf(PRODUCT, world.heads('a')))('a', 'es')).toBeUndefined();
  });
});
