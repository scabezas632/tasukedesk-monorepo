import type { SuggestableArticle } from './article.repository.js';

/** Of a topic (ADR-0042), what it takes to browse by it. */
export interface BrowsedTopic {
  readonly id: string;
  readonly name: string;
  readonly parentTopicId: string | null;
  readonly archived: boolean;
}

/** A topic with the articles that are directly in it. */
export interface TopicShelf extends Pick<BrowsedTopic, 'id' | 'name'> {
  /** 1 for the topic it starts from. */
  readonly depth: number;
  readonly articles: readonly SuggestableArticle[];
}

export interface TopicShelves {
  /** The topics nothing contains, by name; some may have nothing to read. */
  readonly roots: readonly BrowsedTopic[];
  /** The topic and those inside it, each after the one that contains it. One with nothing to read, neither in it nor inside, is not said. */
  readonly under: (topicId: string) => readonly TopicShelf[];
  /** What no topic leads to. */
  readonly loose: readonly SuggestableArticle[];
}

const words = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
/** As a customer looks for something in a list. */
export const byTitle = (a: Pick<SuggestableArticle, 'id' | 'title'>, b: Pick<SuggestableArticle, 'id' | 'title'>): number => words.compare(a.title, b.title) || (a.id < b.id ? -1 : 1);

/**
 * ADR-0170 §8: how a customer goes through the articles of a product, by its topics. An article is in every topic it names, by title, except in one that contains another it names. An
 * archived topic is not said: what it had goes up to the nearest one that is not.
 */
export function shelvesOf(topics: readonly BrowsedTopic[], articles: readonly SuggestableArticle[]): TopicShelves {
  const known = new Map(topics.map((topic) => [topic.id, topic]));
  const open = topics.filter(({ archived }) => !archived).sort((a, b) => words.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
  /** The topic and those that contain it, the nearest first. */
  const pathOf = (topicId: string): readonly BrowsedTopic[] => {
    const path: BrowsedTopic[] = [];
    for (let topic = known.get(topicId); topic !== undefined && !path.includes(topic); topic = known.get(topic.parentTopicId ?? '')) path.push(topic);
    return path;
  };
  const shelf = new Map<string, SuggestableArticle[]>(open.map(({ id }) => [id, []]));
  const loose: SuggestableArticle[] = [];
  for (const article of [...articles].sort(byTitle)) {
    const places = new Set(article.topicIds.flatMap((topicId) => pathOf(topicId).find(({ archived }) => !archived) ?? []));
    const containing = new Set([...places].flatMap(({ id }) => pathOf(id).slice(1)));
    if (places.size === 0) loose.push(article);
    for (const place of places) if (!containing.has(place)) shelf.get(place.id)?.push(article);
  }
  const under = (topicId: string, depth = 1): readonly TopicShelf[] => {
    const own = shelf.get(topicId);
    if (own === undefined) return [];
    const inside = open.filter(({ parentTopicId }) => parentTopicId === topicId).flatMap(({ id }) => under(id, depth + 1));
    return own.length + inside.length === 0 ? [] : [{ id: topicId, name: known.get(topicId)?.name ?? '', depth, articles: own }, ...inside];
  };
  return { roots: open.filter(({ parentTopicId }) => parentTopicId === null), under: (topicId) => under(topicId), loose };
}

/** What is read on some shelves, each article once, by title. */
export const articlesOn = (shelves: readonly TopicShelf[]): readonly SuggestableArticle[] => [...new Set(shelves.flatMap(({ articles }) => articles))].sort(byTitle);

/** How far each topic that contains the chosen one is from it, itself included. */
export function distancesFrom(topicId: string | undefined, topics: ReadonlyArray<Pick<BrowsedTopic, 'id' | 'parentTopicId'>>): ReadonlyMap<string, number> {
  const parents = new Map(topics.map((topic) => [topic.id, topic.parentTopicId]));
  const distances = new Map<string, number>();
  for (let id = topicId ?? null; id !== null && parents.has(id) && !distances.has(id); id = parents.get(id) ?? null) distances.set(id, distances.size);
  return distances;
}

/** How far the nearest topic of an article is, among those: `Infinity` when none is. */
export const distanceTo = ({ topicIds }: Pick<SuggestableArticle, 'topicIds'>, distances: ReadonlyMap<string, number>): number => Math.min(...topicIds.map((id) => distances.get(id) ?? Infinity));
