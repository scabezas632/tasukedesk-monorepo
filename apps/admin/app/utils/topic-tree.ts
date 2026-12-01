import type { Topic } from '@tasuke/sdk';

/** ADR-0042: a topic tree has at most three levels. The API decides; the panel only uses it to offer what can work. */
export const MAX_TOPIC_DEPTH = 3;
/** ADR-0042: what the panel recommends, service and problem («Aplicación Mobile › Problema de Login»). */
export const RECOMMENDED_TOPIC_DEPTH = 2;

/** A topic as the configuration screen shows it: where it sits, the names from its root to it, and how many of its children are active. */
export interface TopicRow {
  readonly topic: Topic;
  readonly depth: number;
  readonly path: readonly string[];
  readonly activeChildren: number;
}

const byName = (a: Topic, b: Topic): number => a.name.localeCompare(b.name);
/** Active topics first, then archived, each by name. */
const activeFirst = (a: Topic, b: Topic): number => Number(a.archived) - Number(b.archived) || byName(a, b);

/**
 * The topics of a product in the order of their tree: each topic followed by its subtopics, active ones first and then by name, at every level. The depth is counted on the list
 * itself, so a topic whose parent is missing from it is shown as a root instead of being lost. The API never sends a cycle or a fourth level, but a list that has one is still
 * shown: every topic once (a visited set), never deeper than `MAX_TOPIC_DEPTH`, and what no root reaches is shown as a root of its own.
 */
export function topicRows(topics: readonly Topic[]): TopicRow[] {
  const ids = new Set(topics.map((t) => t.id));
  const parentOf = (t: Topic): string | null => (t.parentTopicId !== null && ids.has(t.parentTopicId) ? t.parentTopicId : null);
  const rows: TopicRow[] = [];
  const visited = new Set<string>();
  const add = (topic: Topic, path: readonly string[]): void => {
    if (visited.has(topic.id)) return;
    visited.add(topic.id);
    const here = [...path, topic.name];
    rows.push({ topic, depth: here.length, path: here, activeChildren: topics.filter((t) => t.parentTopicId === topic.id && !t.archived).length });
    if (here.length >= MAX_TOPIC_DEPTH) return;
    for (const child of topics.filter((t) => parentOf(t) === topic.id).sort(activeFirst)) add(child, here);
  };
  for (const root of topics.filter((t) => parentOf(t) === null).sort(activeFirst)) add(root, []);
  for (const rest of [...topics].sort(activeFirst)) add(rest, []); // what no root reached: a cycle, or deeper than the limit
  return rows;
}

/** The topics from the root to this one, root first (what the cascading selectors of a ticket start from); empty for a topic that is not in the list. */
export function topicLineage(topics: readonly Topic[], topicId: string): Topic[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const lineage: Topic[] = [];
  for (let current = byId.get(topicId); current !== undefined; current = current.parentTopicId === null ? undefined : byId.get(current.parentTopicId)) {
    if (lineage.length > MAX_TOPIC_DEPTH) break; // a cycle the API never makes
    lineage.unshift(current);
  }
  return lineage;
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The topics whose name holds the text, ignoring accents and case, together with every topic above them, so a match is never shown without the topics it sits under;
 * `null` for a blank text (nothing to filter).
 */
export function topicsMatching(topics: readonly Topic[], query: string): ReadonlySet<string> | null {
  if (query.trim() === '') return null;
  const kept = new Set<string>();
  for (const topic of topics) if (nameMatches(topic.name, query)) for (const above of topicLineage(topics, topic.id)) kept.add(above.id);
  return kept;
}

/** Whether a name holds the text, ignoring accents and case (a blank text matches every name). */
export const nameMatches = (name: string, query: string): boolean => plain(name).includes(plain(query.trim()));

/** The names from the root to a topic («Aplicación Mobile», «Problema de Login»), or `undefined` for a topic that is not in the list. */
export function topicPath(topics: readonly Topic[], topicId: string): string[] | undefined {
  const names = topicLineage(topics, topicId).map((t) => t.name);
  return names.length === 0 ? undefined : names;
}

/** The topic and every topic under it, archived ones included, the topic first and then level by level; each once, so a cycle still ends. */
export function topicSubtree(topics: readonly Topic[], topicId: string): string[] {
  const ids = [topicId];
  const seen = new Set(ids);
  for (let i = 0; i < ids.length; i += 1) {
    for (const child of topics.filter((t) => t.parentTopicId === ids[i] && !seen.has(t.id))) {
      seen.add(child.id); // a cycle the API never makes still ends
      ids.push(child.id);
    }
  }
  return ids;
}

/** The children of a topic (`null`: the roots), by name; with `activeOnly`, the archived ones are left out. */
export function childTopics(topics: readonly Topic[], parentTopicId: string | null, options: { readonly activeOnly?: boolean } = {}): Topic[] {
  return topics.filter((t) => t.parentTopicId === parentTopicId && (options.activeOnly !== true || !t.archived)).sort(byName);
}

/**
 * The topics a topic can be moved under, in the order of the tree: active, outside its own subtree, not its current parent, and deep enough to keep every topic of the subtree
 * (archived ones included) within `MAX_TOPIC_DEPTH`. Moving to the root is a separate choice. The API decides; this only keeps the panel from offering what it would refuse.
 */
export function moveTargets(topics: readonly Topic[], topicId: string): Topic[] {
  const moving = topics.find((t) => t.id === topicId);
  if (moving === undefined) return [];
  const subtree = new Set(topicSubtree(topics, topicId));
  const height = Math.max(...topics.filter((t) => subtree.has(t.id)).map((t) => t.depth - moving.depth + 1));
  return topicRows(topics)
    .map((row) => row.topic)
    .filter((t) => !t.archived && !subtree.has(t.id) && t.id !== moving.parentTopicId && t.depth + height <= MAX_TOPIC_DEPTH);
}
