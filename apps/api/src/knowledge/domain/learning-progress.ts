import type { SuggestableArticle, SuggestableTranslation } from './article.repository.js';
import type { ArticleLanguage } from './article.js';

/** That a person completed an article (ADR-0170 §5): which publication of it they read last, and when. */
export interface ArticleCompletion {
  readonly number: number;
  readonly completedAt: Date;
  /** The one they read it in (ADR-0172 §5); absent for the original, of whoever completed it before there were several. */
  readonly language?: ArticleLanguage | undefined;
}

/** That a person passed an exam (ADR-0170 §6): which one it was then, and when. Changing the exam takes it from nobody. */
export interface ExamPass {
  readonly number: number;
  readonly passedAt: Date;
  /** The one they had its article or its course in (ADR-0172 §5); absent for the original, of whoever passed it before there were several. */
  readonly language?: ArticleLanguage | undefined;
}

/**
 * What a person did in the academy: each article they completed, the day they finished each course and each path, and each exam they passed, by their ids; an exam has that of its article or its course. Kept
 * until somebody asks to erase it (ADR-0170 §10).
 */
export interface LearningProgress {
  readonly articles: ReadonlyMap<string, ArticleCompletion>;
  readonly courses: ReadonlyMap<string, Date>;
  readonly learningPaths: ReadonlyMap<string, Date>;
  readonly exams: ReadonlyMap<string, ExamPass>;
}

export const NO_PROGRESS: LearningProgress = { articles: new Map(), courses: new Map(), learningPaths: new Map(), exams: new Map() };

export interface CompletionState {
  readonly completedAt: Date;
  /** «Actualizado desde que lo leíste»: it was published again since, with a change whoever published it said matters. They keep it completed. */
  readonly updated: boolean;
}

/** Of an article, what tells whether it changed for whoever completed it, in each language it is published in. */
export interface CompletableArticle extends Pick<SuggestableArticle, 'id' | 'mattersSince'> {
  readonly translations: ReadonlyArray<Pick<SuggestableTranslation, 'language' | 'mattersSince'>>;
}

/** ADR-0172 §5: it goes by the language they read, or by the original once that one is not there any more. */
const changedFor = ({ mattersSince, translations }: CompletableArticle, { number, language }: Pick<ArticleCompletion, 'number' | 'language'>): boolean =>
  number < (translations.find((translation) => translation.language === language)?.mattersSince ?? mattersSince);

/** How somebody has an article, which is completed in every language at once; `null` when they did not complete it. */
export function completionOf(article: CompletableArticle, { articles }: LearningProgress): CompletionState | null {
  const completion = articles.get(article.id);
  return completion === undefined ? null : { completedAt: completion.completedAt, updated: changedFor(article, completion) };
}

/**
 * Whether completing this publication takes the place of the one they had: a newer one does. An older one of another language does too when it leaves them up to date and they were not, since
 * the numbers of an article are the same count for every language.
 */
export const takesThePlace = (article: CompletableArticle, next: Pick<ArticleCompletion, 'number' | 'language'>, had: ArticleCompletion): boolean =>
  next.number > had.number || (next.language !== had.language && changedFor(article, had) && !changedFor(article, next));

/** A course as one person goes through it. */
export interface CourseWalk {
  /** In the order of the course. Never empty. */
  readonly articles: readonly SuggestableArticle[];
  /** How many of those they completed. */
  readonly completedCount: number;
  readonly finishedAt: Date | null;
}

const latest = (days: readonly Date[]): Date => new Date(Math.max(...days.map((day) => day.getTime())));

/**
 * ADR-0170 §5: the articles of a course that the customers read now, and how far this person is. It is finished once all of them are completed, and its exam passed if it asks for one, in any
 * order; and stays so: whoever finished it does not see the articles that are added later, unless nothing of what they completed is left. `null` while there is nothing to read in it.
 */
export function walkOf(
  course: { readonly id: string; readonly articleIds: readonly string[]; readonly asksForExam?: boolean },
  readable: ReadonlyMap<string, SuggestableArticle>,
  progress: LearningProgress,
): CourseWalk | null {
  const articles = course.articleIds.flatMap((id) => readable.get(id) ?? []);
  if (articles.length === 0) return null;
  const completed = articles.filter(({ id }) => progress.articles.has(id));
  const passedAt = course.asksForExam === true ? progress.exams.get(course.id)?.passedAt : undefined;
  const nothingLeft = completed.length === articles.length && (course.asksForExam !== true || passedAt !== undefined);
  const days = [...completed.flatMap(({ id }) => progress.articles.get(id)?.completedAt ?? []), ...(passedAt === undefined ? [] : [passedAt])];
  const finishedAt = progress.courses.get(course.id) ?? (nothingLeft ? latest(days) : null);
  return { articles: finishedAt !== null && completed.length > 0 ? completed : articles, completedCount: completed.length, finishedAt };
}

/** A path of courses as one person goes through it. */
export interface PathWalk<T> {
  /** In the order of the path. Never empty. */
  readonly courses: readonly T[];
  /** How many of those they finished. */
  readonly completedCount: number;
  readonly finishedAt: Date | null;
}

/**
 * ADR-0177 §3: the courses of a path that the customers see now, each as this person goes through it, and how far they are. It is finished once all of them are, on the day of the last one; and
 * stays so, as a course: whoever finished it does not see the courses added later, unless nothing of what they finished is left. `null` while there is no course in it.
 */
export function pathWalkOf<T extends { readonly finishedAt: Date | null }>(learningPathId: string, courses: readonly T[], progress: LearningProgress): PathWalk<T> | null {
  if (courses.length === 0) return null;
  const done = courses.filter(({ finishedAt }) => finishedAt !== null);
  const days = done.flatMap(({ finishedAt }) => finishedAt ?? []);
  const finishedAt = progress.learningPaths.get(learningPathId) ?? (done.length === courses.length ? latest(days) : null);
  return { courses: finishedAt !== null && done.length > 0 ? done : courses, completedCount: done.length, finishedAt };
}
