import type { ArticleListItem, TicketTopicCount, Topic } from '@tasuke/sdk';
import type { UncoveredTopic } from './article-indicators';
import { needsReview } from './articles';
import { nameMatches, topicPath, topicRows, topicSubtree } from './topic-tree';

/**
 * The list of articles of Dojo (ADR-0170 §9): the topics it is grouped by, the views of what waits, and what there is to do. All of it comes from the one list the API gives of a product.
 */
export type ArticleView = 'review' | 'outdated' | 'unpublished' | 'unowned' | 'archived';
/** The topic of the articles that have none. */
export const NO_TOPIC = 'NONE';
/** The group of what a search finds in every topic. */
export const FOUND = 'FOUND';
export interface ArticleSelection {
  readonly query: string;
  /** A topic takes its subtopics with it; empty for any, `NO_TOPIC` for the articles without one. */
  readonly topicId: string;
  readonly view: ArticleView | '';
}
export const EVERY_ARTICLE: ArticleSelection = { query: '', topicId: '', view: '' };

const current = (article: ArticleListItem): boolean => article.status !== 'ARCHIVED';
const unpublished = (article: ArticleListItem): boolean => article.status === 'DRAFT' || (article.status === 'PUBLISHED' && article.hasDraft) || (current(article) && article.translations.some(({ hasDraft }) => hasDraft));
/** ADR-0172 §4: the original was published again since what one of its translations says. */
const behind = (article: ArticleListItem): boolean => current(article) && article.translations.some(({ outdated }) => outdated);
const unowned = (article: ArticleListItem): boolean => current(article) && article.review?.owner === null;
const IN_VIEW: Readonly<Record<ArticleView, (article: ArticleListItem) => boolean>> = {
  review: (article) => article.status === 'PUBLISHED' && needsReview(article.review),
  outdated: behind,
  unpublished,
  unowned,
  archived: (article) => !current(article),
};

export interface ViewCount {
  readonly view: ArticleView;
  readonly count: number;
}
/** The views that hold something: of drafts, owners and archived ones only who writes is told, and who has nobody only concerns an editor. */
export function articleViews(articles: readonly ArticleListItem[], { writes, edits }: { readonly writes: boolean; readonly edits: boolean }): ViewCount[] {
  if (!writes) return [];
  const views: ArticleView[] = ['review', 'outdated', 'unpublished', ...(edits ? (['unowned'] as const) : []), 'archived'];
  return views.map((view) => ({ view, count: articles.filter(IN_VIEW[view]).length })).filter(({ count }) => count > 0);
}

/** A title or the name of who is in charge. */
const matches = (article: ArticleListItem, query: string): boolean => nameMatches(article.title, query) || (query.trim() !== '' && nameMatches(article.review?.owner?.displayName ?? '', query));
const found = (articles: readonly ArticleListItem[], selection: ArticleSelection): ArticleListItem[] => {
  const inSelection = selection.view === '' ? current : IN_VIEW[selection.view];
  return articles.filter((article) => inSelection(article) && matches(article, selection.query));
};

const withoutTopic = (topics: readonly Topic[]) => {
  const known = new Set(topics.map(({ id }) => id));
  return (article: ArticleListItem): boolean => !article.topicIds.some((id) => known.has(id));
};
const inSubtree = (topics: readonly Topic[], topicId: string) => {
  const subtree = new Set(topicSubtree(topics, topicId));
  return (article: ArticleListItem): boolean => article.topicIds.some((id) => subtree.has(id));
};

export interface TopicEntry {
  readonly id: string;
  readonly name: string;
  readonly depth: number;
  readonly path: readonly string[];
  /** How many articles that are not archived it holds, counting its subtopics, each once. */
  readonly count: number;
  readonly archived: boolean;
}
/** The topics of the tree with what each holds; an archived one only while it holds something, since nobody can write for it. */
export function topicEntries(articles: readonly ArticleListItem[], topics: readonly Topic[]): TopicEntry[] {
  const kept = articles.filter(current);
  return topicRows(topics)
    .map(({ topic, depth, path }) => ({ id: topic.id, name: topic.name, depth, path, archived: topic.archived, count: kept.filter(inSubtree(topics, topic.id)).length }))
    .filter(({ archived, count }) => !archived || count > 0);
}
export const withoutTopicCount = (articles: readonly ArticleListItem[], topics: readonly Topic[]): number => articles.filter(current).filter(withoutTopic(topics)).length;

export interface GroupedArticle {
  readonly article: ArticleListItem;
  /** Where the article is under the topic of its group: the names below it, one list per topic of the article. What a search found has no such topic, so they are the names from the root. */
  readonly below: readonly (readonly string[])[];
}
export interface ArticleGroup {
  readonly id: string;
  /** The names from the root to the topic of the group; empty for the articles without topic and for what a search found. */
  readonly path: readonly string[];
  readonly items: readonly GroupedArticle[];
}

/**
 * One group per root topic in the order of the topics, or the chosen topic alone, and the articles without topic last. A topic without articles is a group too, unless the agent is looking
 * for something or in a view. What a search finds in every topic is one group, where an article of several root topics is once, with all of them.
 */
export function articleGroups(articles: readonly ArticleListItem[], topics: readonly Topic[], selection: ArticleSelection): ArticleGroup[] {
  const shown = found(articles, selection);
  const rows = topicRows(topics);
  const searching = selection.query.trim() !== '';
  if (searching && selection.topicId === '') {
    const items = shown.map((article) => ({ article, below: rows.filter(({ topic }) => article.topicIds.includes(topic.id)).map(({ path }) => path) }));
    return items.length === 0 ? [] : [{ id: FOUND, path: [], items }];
  }
  const heads = rows.filter(({ topic, depth }) => (selection.topicId === '' ? depth === 1 : topic.id === selection.topicId));
  const groups = heads.map(({ topic: { id, archived }, path }) => {
    const subtree = new Set(topicSubtree(topics, id));
    const items = shown.filter(inSubtree(topics, id)).map((article) => ({
      article,
      below: article.topicIds.filter((topicId) => topicId !== id && subtree.has(topicId)).flatMap((topicId) => [topicPath(topics, topicId)?.slice(path.length) ?? []]),
    }));
    return { id, path, items, archived };
  });
  if (selection.topicId === '' || selection.topicId === NO_TOPIC) groups.push({ id: NO_TOPIC, path: [], items: shown.filter(withoutTopic(topics)).map((article) => ({ article, below: [] })), archived: true });
  const browsing = selection.view === '' && !searching;
  return groups.filter(({ items, archived }) => items.length > 0 || (browsing && !archived)).map(({ id, path, items }) => ({ id, path, items }));
}

/** The tickets of a topic and its subtopics, and whether the count stopped short. */
export function topicTickets(counts: readonly TicketTopicCount[], topics: readonly Topic[], topicId: string): { readonly count: number; readonly capped: boolean } {
  const subtree = new Set(topicSubtree(topics, topicId));
  const inside = counts.filter((entry) => entry.topicId !== null && subtree.has(entry.topicId));
  return { count: inside.reduce((sum, { count }) => sum + count, 0), capped: inside.some(({ capped }) => capped) };
}

/** What is asked about without an article, a branch at a time: a topic takes the tickets of those under it that have none either, as its group in the list says them. */
export function askedBranches(gaps: readonly UncoveredTopic[], topics: readonly Topic[]): UncoveredTopic[] {
  const branches = gaps.map((gap) => ({ gap, inside: new Set(topicSubtree(topics, gap.id)) }));
  return branches
    .filter(({ gap }) => !branches.some((other) => other.gap.id !== gap.id && other.inside.has(gap.id)))
    .map(({ gap, inside }) => {
      const asked = gaps.filter(({ id }) => inside.has(id));
      return { ...gap, count: asked.reduce((sum, { count }) => sum + count, 0), capped: asked.some(({ capped }) => capped) };
    })
    .sort((a, b) => b.count - a.count);
}

export const MAX_TODOS = 3;
/** One thing to do; `rest` is how many more of its kind there are. */
export type Todo = { readonly rest: number } & (
  | { readonly kind: 'review'; readonly article: ArticleListItem; readonly when: 'overdue' | 'today' | 'tomorrow' | 'date'; readonly on: string }
  | { readonly kind: 'unowned'; readonly article: ArticleListItem }
  | { readonly kind: 'outdated'; readonly article: ArticleListItem }
  | { readonly kind: 'draft'; readonly article: ArticleListItem; readonly mine: boolean; readonly name: string }
  | { readonly kind: 'gap'; readonly topic: UncoveredTopic }
);

const day = (moment: number): string => new Date(moment).toISOString().slice(0, 10);
const DAY = 24 * 60 * 60 * 1000;

function reviewTodo(articles: readonly ArticleListItem[], agentId: string | undefined, now: number): Todo | undefined {
  const mine = articles.filter((article) => IN_VIEW.review(article) && article.review?.owner?.agentId === agentId).sort((a, b) => (a.review?.on ?? '').localeCompare(b.review?.on ?? ''));
  const [article] = mine;
  if (article?.review?.on == null) return undefined;
  const { on, state } = article.review;
  const when = state === 'OVERDUE' ? 'overdue' : on === day(now) ? 'today' : on === day(now + DAY) ? 'tomorrow' : 'date';
  return { kind: 'review', article, when, on, rest: mine.length - 1 };
}

/** Mine before those of others, the last one edited first; of somebody else only an editor is told, since only they can publish it. */
function draftTodo(articles: readonly ArticleListItem[], agentId: string | undefined, edits: boolean): Todo | undefined {
  const drafts = articles.filter(unpublished).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const own = drafts.filter(({ updatedBy }) => updatedBy !== null && updatedBy.agentId === agentId);
  const [article] = own.length > 0 ? own : edits ? drafts.filter(({ updatedBy }) => updatedBy !== null) : [];
  if (article?.updatedBy == null) return undefined;
  const theirs = drafts.filter(({ updatedBy }) => updatedBy?.agentId === article.updatedBy?.agentId);
  return { kind: 'draft', article, mine: own.length > 0, name: article.updatedBy.displayName, rest: theirs.length - 1 };
}

/** ADR-0172 §4: a translation behind is pending of whoever is in charge of the article. */
function outdatedTodo(articles: readonly ArticleListItem[], agentId: string | undefined): Todo | undefined {
  const mine = articles.filter((article) => behind(article) && article.review?.owner?.agentId === agentId);
  return mine[0] === undefined ? undefined : { kind: 'outdated', article: mine[0], rest: mine.length - 1 };
}

/** What waits for the agent who writes, the most pressing first: `gaps` are the topics with tickets and no published article, the most asked first. */
export function articleTodos(articles: readonly ArticleListItem[], options: { readonly agentId?: string | undefined; readonly edits: boolean; readonly gaps: readonly UncoveredTopic[]; readonly now: number }): Todo[] {
  const nobody = options.edits ? articles.filter(unowned) : [];
  const [gap] = options.gaps;
  const all: (Todo | undefined)[] = [
    reviewTodo(articles, options.agentId, options.now),
    outdatedTodo(articles, options.agentId),
    nobody[0] === undefined ? undefined : { kind: 'unowned', article: nobody[0], rest: nobody.length - 1 },
    draftTodo(articles, options.agentId, options.edits),
    gap === undefined ? undefined : { kind: 'gap', topic: gap, rest: options.gaps.length - 1 },
  ];
  return all.filter((todo): todo is Todo => todo !== undefined).slice(0, MAX_TODOS);
}
