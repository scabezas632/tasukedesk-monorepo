import type { ArticleLanguage } from '../../domain/article.js';
import type { LearningProgress } from '../../domain/learning-progress.js';

export interface CompletedArticle {
  /** Names what the product keeps of the person, when this is the first thing. */
  readonly id: string;
  readonly contactId: string;
  readonly productId: string;
  readonly articleId: string;
  /** Which publication of it they read. */
  readonly number: number;
  /** The language they read it in (ADR-0172 §5). */
  readonly language?: ArticleLanguage | undefined;
  /** The number of the completion whose place it takes although it is not older: that of another language, which changed since. */
  readonly insteadOf?: number | undefined;
  readonly at: Date;
}

export interface PassedExam {
  /** Names what the product keeps of the person, when this is the first thing. */
  readonly id: string;
  readonly contactId: string;
  readonly productId: string;
  readonly examId: string;
  /** Which exam it was. */
  readonly number: number;
  /** The one they had its article or its course in (ADR-0172 §5). */
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

export interface CourseToFinish {
  readonly productId: string;
  readonly courseId: string;
  /** All that has to be completed. With none, nobody finishes it. */
  readonly articleIds: readonly string[];
  /** The exam that has to be passed too. */
  readonly examId?: string | undefined;
  readonly at: Date;
  /** Only for this person; for everybody when it is absent. */
  readonly contactId?: string | undefined;
}

export interface LearningPathToFinish {
  readonly productId: string;
  readonly learningPathId: string;
  /** All that has to be finished: the courses the customers see in it. With none, nobody finishes it. */
  readonly courseIds: readonly string[];
  /** Only for this person; for everybody when it is absent. */
  readonly contactId?: string | undefined;
}

/** An article, a course, a path or the exam of one of the first two, of a product. */
export interface Completable {
  readonly kind: 'ARTICLE' | 'COURSE' | 'PATH' | 'EXAM';
  readonly id: string;
  readonly productId: string;
}

/** Somebody who completed an article, finished a course or passed an exam. */
export interface Completer {
  readonly contactId: string;
  readonly completedAt: Date;
}

/**
 * What each person completed in the academy (ADR-0170 §5, §10), in the organization of the context. It is personal data that is erased when somebody asks for it, so completing something is no
 * event: the audit trail is erased for nobody (ADR-0191 §6). Said again, a write changes nothing, and two at once leave what one would.
 */
export interface LearningProgressStore {
  /** What the person completed in these products, all together. */
  of(contactId: string, productIds: readonly string[]): Promise<LearningProgress>;
  /** The same of each of these people, by their id; whoever did nothing in them is not named. */
  ofPeople(contactIds: readonly string[], productIds: readonly string[]): Promise<ReadonlyMap<string, LearningProgress>>;
  /** Each article once, whatever the language. A publication newer than the one they had completed takes its place, and its day, and so does one `insteadOf` it; any other changes nothing. */
  complete(article: CompletedArticle): Promise<void>;
  /** Each exam once: whoever passed it, passed it, and doing it again changes nothing. */
  pass(exam: PassedExam): Promise<void>;
  /** Whoever completed all of these articles, passed the exam if there is one, and had not finished the course, finished it for good. */
  finish(course: CourseToFinish): Promise<void>;
  /** Whoever finished all of these courses and had not finished the path, finished it for good, on the day of the last one (ADR-0177 §3). */
  finishPath(path: LearningPathToFinish): Promise<void>;
  /** Who completed it, the last one first, from the one after `after`. `total` counts them all. */
  completersOf(what: Completable, page: { readonly limit: number; readonly after?: Completer | undefined }): Promise<{ readonly total: number; readonly completers: readonly Completer[] }>;
  /** How many people finished each course of the product; a course nobody finished is not named. */
  finishersByCourse(productId: string): Promise<ReadonlyMap<string, number>>;
  /** The same of each path. */
  finishersByLearningPath(productId: string): Promise<ReadonlyMap<string, number>>;
  /** How many articles the person completed in each of these products, and how many exams they passed; a product where they did neither is not named. */
  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, { readonly completed: number; readonly passed: number }>>;
  /**
   * Whether the product keeps anything of the person. Called in a unit of work it stays so until the end of it: an erasure at the same moment, of which nothing may be left (ADR-0170 §10),
   * comes wholly before, and this says no, or wholly after.
   */
  hold(contactId: string, productId: string): Promise<boolean>;
  /** Erases what the product keeps of the person, and says whether there was anything. Joins the unit of work it is called in. */
  erase(contactId: string, productId: string): Promise<boolean>;
}
