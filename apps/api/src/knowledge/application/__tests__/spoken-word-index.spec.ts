import { describe, expect, it } from 'vitest';
import type { ArticleCaptions } from '../../domain/article-captions.js';
import { SpokenWordIndex } from '../spoken-word-index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-12-31T12:00:00.000Z');

/** ADR-0187: what the videos say stays in the memory of the API, which has to stay bounded. */
describe('what the videos say, kept in memory', () => {
  const shelf = (texts: Readonly<Record<string, string>>) => {
    const reads: (readonly string[])[] = [];
    const read = (_product: string, ids: readonly string[]) => {
      reads.push(ids);
      const found = ids.flatMap((id): ArticleCaptions[] => {
        const text = texts[id];
        return text === undefined ? [] : [{ id, productId: PRODUCT, videoId: `video-${id}`, cues: [{ start: 0, end: 1000, text }], createdAt: NOW, createdBy: null, usedAt: NOW, removedAt: null }];
      });
      return Promise.resolve(found);
    };
    return { reads, read };
  };

  it('says of which video it is and its words, and leaves out what the product does not have', async () => {
    const found = await new SpokenWordIndex(shelf({ a: 'Aprobar presupuestos' })).find(PRODUCT, ['a', 'b']);
    expect([...found.keys()]).toEqual(['a']);
    expect(found.get('a')).toMatchObject({ videoId: 'video-a', cues: [{ text: 'Aprobar presupuestos' }] });
    expect(found.get('a')?.terms.size).toBe(2);
  });

  it('drops the least recently used first, and reads them again when they are asked for', async () => {
    const world = shelf({ a: 'cinco', b: 'cinco', c: 'cinco' });
    const index = new SpokenWordIndex(world, 10);
    for (const id of ['a', 'b', 'a', 'c', 'a', 'b']) await index.find(PRODUCT, [id]);
    expect(world.reads).toEqual([['a'], ['b'], ['c'], ['b']]);
  });

  it('answers all it was asked for, even more than it keeps, reading them by parts', async () => {
    const ids = Array.from({ length: 120 }, (_, at) => `id${at}`);
    const world = shelf(Object.fromEntries(ids.map((id) => [id, 'palabra'])));
    expect((await new SpokenWordIndex(world, 10).find(PRODUCT, ids)).size).toBe(120);
    expect(world.reads.map((read) => read.length)).toEqual([50, 50, 20]);
  });
});
