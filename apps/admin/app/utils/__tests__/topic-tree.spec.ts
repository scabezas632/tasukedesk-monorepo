import { describe, expect, it } from 'vitest';
import type { Topic } from '@tasuke/sdk';
import { MAX_TOPIC_DEPTH, RECOMMENDED_TOPIC_DEPTH, childTopics, moveTargets, topicLineage, topicPath, topicRows, topicSubtree, topicsMatching } from '../topic-tree';

const topic = (id: string, name: string, parentTopicId: string | null, depth: number, archived = false): Topic => ({ id, productId: 'p', name, parentTopicId, depth, archived });

// Aplicación Mobile › Problema de Login › Android; Aplicación Mobile › Pagos (archived); Portal Web; Antiguo (archived root).
const topics: Topic[] = [
  topic('web', 'Portal Web', null, 1),
  topic('login', 'Problema de Login', 'mobile', 2),
  topic('old', 'Antiguo', null, 1, true),
  topic('android', 'Android', 'login', 3),
  topic('mobile', 'Aplicación Mobile', null, 1),
  topic('pay', 'Pagos', 'mobile', 2, true),
];

describe('the topic tree of the panel (ADR-0042)', () => {
  it('allows three levels and recommends two', () => {
    expect([MAX_TOPIC_DEPTH, RECOMMENDED_TOPIC_DEPTH]).toEqual([3, 2]);
  });

  it('orders the rows as a tree: each topic followed by its subtopics, active ones first and then by name, at every level', () => {
    expect(topicRows(topics).map((row) => [row.topic.id, row.depth])).toEqual([
      ['mobile', 1], ['login', 2], ['android', 3], ['pay', 2], ['web', 1], ['old', 1],
    ]);
  });

  it('says for each row its path of names and how many of its children are active', () => {
    const rows = topicRows(topics);
    const byId = (id: string) => rows.find((row) => row.topic.id === id)!;
    expect(byId('android').path).toEqual(['Aplicación Mobile', 'Problema de Login', 'Android']);
    expect(byId('mobile').activeChildren).toBe(1);
    expect(byId('web').activeChildren).toBe(0);
  });

  // Review R3: the API never sends a cycle, but a list that has one must neither hang the screen nor lose its topics.
  it('shows the topics of a cycle once each, as roots, instead of losing them', () => {
    const cycle = [topic('a', 'Alfa', 'b', 2), topic('b', 'Beta', 'a', 2), topic('r', 'Raíz', null, 1)];
    const rows = topicRows(cycle);
    expect(rows.map((row) => row.topic.id).sort()).toEqual(['a', 'b', 'r']);
    expect(new Set(rows.map((row) => row.topic.id)).size).toBe(rows.length);
    expect(rows.every((row) => row.depth >= 1 && row.depth <= MAX_TOPIC_DEPTH)).toBe(true);
  });

  it('ends the subtree of a topic in a cycle, each topic once', () => {
    const cycle = [topic('a', 'Alfa', 'b', 2), topic('b', 'Beta', 'a', 2)];
    expect(topicSubtree(cycle, 'a')).toEqual(['a', 'b']);
  });

  it('keeps a topic whose parent is not in the list as a root, instead of losing it', () => {
    expect(topicRows([topic('orphan', 'Huérfano', 'gone', 2)]).map((row) => [row.topic.id, row.depth])).toEqual([['orphan', 1]]);
  });

  it('answers the path of names of a topic, and none for an unknown one', () => {
    expect(topicPath(topics, 'login')).toEqual(['Aplicación Mobile', 'Problema de Login']);
    expect(topicPath(topics, 'web')).toEqual(['Portal Web']);
    expect(topicPath(topics, 'nope')).toBeUndefined();
  });

  it('answers the subtree of a topic, itself first and then level by level', () => {
    expect(topicSubtree(topics, 'mobile')).toEqual(['mobile', 'login', 'pay', 'android']);
    expect(topicSubtree(topics, 'android')).toEqual(['android']);
  });

  it('answers the children of a parent (or the roots), active ones only when asked, by name', () => {
    expect(childTopics(topics, null).map((t) => t.id)).toEqual(['old', 'mobile', 'web']);
    expect(childTopics(topics, null, { activeOnly: true }).map((t) => t.id)).toEqual(['mobile', 'web']);
    expect(childTopics(topics, 'mobile', { activeOnly: true }).map((t) => t.id)).toEqual(['login']);
  });

  describe('where a topic can move', () => {
    it('offers the active topics outside its subtree that keep every level within three, in the order of the tree', () => {
      expect(moveTargets(topics, 'login').map((t) => t.id)).toEqual(['web']); // under web: login at 2, android at 3
      expect(moveTargets(topics, 'mobile').map((t) => t.id)).toEqual([]); // its subtree has three levels: under anything it would have four
    });

    it('never offers the parent it already has, nor an archived topic', () => {
      expect(moveTargets(topics, 'android').map((t) => t.id)).toEqual(['mobile', 'web']);
      expect(moveTargets(topics, 'web').map((t) => t.id)).toEqual(['mobile', 'login']);
    });
  });

  it('answers the lineage of a topic, root first (what the cascading selectors start from), and none for an unknown one', () => {
    expect(topicLineage(topics, 'android').map((t) => t.id)).toEqual(['mobile', 'login', 'android']);
    expect(topicLineage(topics, 'pay').map((t) => t.id)).toEqual(['mobile', 'pay']);
    expect(topicLineage(topics, 'nope')).toEqual([]);
  });

  it('finds the topics whose name holds the text, ignoring accents and case, with every topic above them', () => {
    expect(topicsMatching(topics, '  ')).toBeNull();
    expect([...topicsMatching(topics, 'ANDROID')!].sort()).toEqual(['android', 'login', 'mobile']);
    expect([...topicsMatching(topics, 'aplicacion')!]).toEqual(['mobile']);
    expect([...topicsMatching(topics, 'nada')!]).toEqual([]);
  });
});
