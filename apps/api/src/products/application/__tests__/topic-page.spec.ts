import { describe, expect, it } from 'vitest';
import { topicPageOf } from '../ports/topic-page.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const [A, B, C] = ['00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-00000000000c'];
const topic = (id: string, parentTopicId: string | null, name: string) => ({ id, parentTopicId, name, archived: false });

describe('topicPageOf (a page cut from the one tree of a product)', () => {
  it('answers each topic with its parent and its depth, newest first', () => {
    const rows = topicPageOf(PRODUCT, [topic(A, null, 'Raíz'), topic(B, A, 'Hijo')], { limit: 10 });
    expect(rows.map((row) => [row.id, row.parentTopicId, row.depth])).toEqual([[B, A, 2], [A, null, 1]]);
  });

  // Review R3: a stored tree whose depths cannot be computed is corruption; it is never served as if its topics were roots.
  it.each([
    ['a cycle', [topic(A, B, 'Secret name A'), topic(B, A, 'Secret name B')]],
    ['a parent outside the tree', [topic(C, '00000000-0000-7000-8000-0000000000ff', 'Secret name C')]],
  ])('fails loudly for %s, naming no topic', (_, topics) => {
    expect(() => topicPageOf(PRODUCT, topics, { limit: 10 })).toThrow('The topic tree of the product cannot be read as a tree');
    try {
      topicPageOf(PRODUCT, topics, { limit: 10 });
    } catch (error) {
      expect(String(error)).not.toContain('Secret');
    }
  });
});
