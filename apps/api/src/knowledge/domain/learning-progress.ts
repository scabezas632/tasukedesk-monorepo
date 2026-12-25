import type { SuggestableArticle } from './article.repository.js';

/** That a person completed an article (ADR-0170 §5): which publication of it they read last, and when. */
export interface ArticleCompletion {
  readonly number: number;
  readonly completedAt: Date;
}

/** That a person passed an exam (ADR-0170 §6): which one it was then, and when. Changing the exam takes it from nobody. */
export interface ExamPass {
  readonly number: number;
  readonly passedAt: Date;
}

/**
 * What a person did in the academy: each article they completed, the day they finished each path and each exam they passed, by their ids; an exam has that of its article or its path. Kept
 * until somebody asks to erase it (ADR-0170 §10).
 */
export interface LearningProgress {
  readonly articles: ReadonlyMap<string, ArticleCompletion>;
  readonly paths: ReadonlyMap<string, Date>;
  readonly exams: ReadonlyMap<string, ExamPass>;
}

export const NO_PROGRESS: LearningProgress = { articles: new Map(), paths: new Map(), exams: new Map() };

export interface CompletionState {
  readonly completedAt: Date;
  /** «Actualizado desde que lo leíste»: it was published again since, with a change whoever published it said matters. They keep it completed. */
  readonly updated: boolean;
}

/** How somebody has an article; `null` when they did not complete it. */
export function completionOf({ id, mattersSince }: Pick<SuggestableArticle, 'id' | 'mattersSince'>, { articles }: LearningProgress): CompletionState | null {
  const completion = articles.get(id);
  return completion === undefined ? null : { completedAt: completion.completedAt, updated: completion.number < mattersSince };
}

/** A path as one person goes through it. */
export interface PathWalk {
  /** In the order of the path. Never empty. */
  readonly articles: readonly SuggestableArticle[];
  /** How many of those they completed. */
  readonly completedCount: number;
  readonly finishedAt: Date | null;
}

const latest = (days: readonly Date[]): Date => new Date(Math.max(...days.map((day) => day.getTime())));

/**
 * ADR-0170 §5: the articles of a path that the customers read now, and how far this person is. It is finished once all of them are completed, and its exam passed if it asks for one, in any
 * order; and stays so: whoever finished it does not see the articles that are added later, unless nothing of what they completed is left. `null` while there is nothing to read in it.
 */
export function walkOf(
  path: { readonly id: string; readonly articleIds: readonly string[]; readonly asksForExam?: boolean },
  readable: ReadonlyMap<string, SuggestableArticle>,
  progress: LearningProgress,
): PathWalk | null {
  const articles = path.articleIds.flatMap((id) => readable.get(id) ?? []);
  if (articles.length === 0) return null;
  const completed = articles.filter(({ id }) => progress.articles.has(id));
  const passedAt = path.asksForExam === true ? progress.exams.get(path.id)?.passedAt : undefined;
  const nothingLeft = completed.length === articles.length && (path.asksForExam !== true || passedAt !== undefined);
  const days = [...completed.flatMap(({ id }) => progress.articles.get(id)?.completedAt ?? []), ...(passedAt === undefined ? [] : [passedAt])];
  const finishedAt = progress.paths.get(path.id) ?? (nothingLeft ? latest(days) : null);
  return { articles: finishedAt !== null && completed.length > 0 ? completed : articles, completedCount: completed.length, finishedAt };
}
