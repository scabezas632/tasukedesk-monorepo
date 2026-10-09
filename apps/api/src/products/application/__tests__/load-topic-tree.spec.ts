import { describe, expect, it, vi } from 'vitest';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TopicNotFoundError } from '../../domain/topic.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { loadTreeOfTopic } from '../load-topic-tree.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-00000000abcd'; // letters: its upper case is another spelling of the same id

async function aStore(): Promise<InMemoryTopicTreeRepository> {
  const trees = new InMemoryTopicTreeRepository();
  expectOk(await trees.save(TopicTree.fromSnapshot({ id: PRODUCT, version: 0, topics: [{ id: TOPIC, parentTopicId: null, name: 'Acceso', archived: false }] })));
  return trees;
}

describe('loadTreeOfTopic (the tree that holds a topic, from an id as a request typed it)', () => {
  it('finds the tree by the id of the topic in any letter case, and answers the canonical id', async () => {
    const trees = await aStore();
    const lookup = vi.spyOn(trees, 'findByTopic');
    const { tree, topicId } = expectOk(await loadTreeOfTopic(trees, TOPIC.toUpperCase()));
    expect(topicId).toBe(TOPIC);
    expect(tree.productId).toBe(PRODUCT);
    expect(lookup.mock.calls).toEqual([[TOPIC]]); // the store is asked for the canonical id
  });

  it('answers "not found" for a topic no tree holds', async () => {
    expectErr(await loadTreeOfTopic(await aStore(), '00000000-0000-7000-8000-0000000000ee'), TopicNotFoundError);
  });

  it.each(['Acceso', 'ada@example.test', ''])('answers "not found" for %j, which is not an id, without asking the store (it would throw on it)', async (value) => {
    const trees = await aStore();
    trees.findByTopic = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
    const refused = expectErr(await loadTreeOfTopic(trees, value), TopicNotFoundError);
    expect(refused.message).not.toContain(value === '' ? 'never' : value);
  });
});
