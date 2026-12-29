import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { Article, ArticleLanguage } from '../domain/article.js';
import { turnOf } from '../domain/exam-attempt.js';
import type { ExamAttempt } from '../domain/exam-attempt.js';
import { ExamAlreadyAnsweredError, ExamAttemptsExhaustedError, ExamChangedError, ExamNotFoundError } from '../domain/exam.errors.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { AskedQuestion, Exam, ExamKind, QuestionAnswer } from '../domain/exam.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import { walkOf } from '../domain/learning-progress.js';
import type { LearningProgress } from '../domain/learning-progress.js';
import { readableBy } from './customer-articles.js';
import { endingsOf, readableCourse, readingOf } from './customer-courses.js';
import { pathEndingsOf } from './learning-path-settling.js';
import type { PathEndingDeps } from './learning-path-settling.js';
import { givesCertificate } from './given-certificate.js';
import type { ExamAttemptStore } from './ports/exam-attempt.store.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

export interface CustomerExamsDeps {
  readonly exams: Pick<ExamRepository, 'findById' | 'askedOfCourses'>;
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly courses: Pick<CourseRepository, 'findById' | 'listPublished'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'reads'>;
  readonly attempts: Pick<ExamAttemptStore, 'lastOf' | 'record'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'pass' | 'complete' | 'finish' | 'finishPath'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames'>;
  readonly clock: Clock;
  /** From 0 up to 1, without 1: the order each customer gets the questions in. Nothing secret depends on it. */
  readonly random: () => number;
}

interface ArticleToReview {
  readonly id: string;
  readonly title: string;
}

/** An exam that is on, of an article or a course the customer reads. */
interface OpenedExam {
  readonly exam: Exam;
  readonly contactId: string;
  /** That of its article or its course, and the language it is in: the original when it is not said in that of the customer. */
  readonly title: string;
  readonly language: ArticleLanguage;
  /** The one the exam is asked in, all of it (ADR-0172 §6). */
  readonly askedIn: ArticleLanguage;
  /** Where a question is reviewed, while the customer reads it. */
  readonly reviewIn: (articleId: string | null) => ArticleToReview | null;
  /** Whether they did all it takes to have the certificate of the article or the course; never of one whose editor asked for none (§7). */
  readonly certified: (progress: LearningProgress) => boolean;
  /** The article it completes; none at the end of a course. */
  readonly article?: Article;
}

/**
 * ADR-0170 §2, §6: whoever reads the article, or goes through the course, takes its exam. Any other case is the same not found, so nobody learns that somebody is writing one. ADR-0172 §6: that of
 * an article comes in the language it is read in, that of a course in the one of the customer, and either in the original when it is not all said so.
 */
async function openExam(deps: Pick<CustomerExamsDeps, 'exams' | 'articles' | 'courses' | 'customers'>, actor: ActorRef, examId: string, wanted?: ArticleLanguage): Promise<Option<OpenedExam>> {
  const found = await deps.exams.findById(examId);
  if (actor.type !== 'CONTACT' || found.isNone() || !found.unwrap().enabled) return None;
  const [exam, { contactId }] = [found.unwrap(), actor];
  if (exam.kind === 'ARTICLE') {
    const readable = await readableBy(deps, actor, exam.id);
    if (readable.isNone()) return None;
    const article = readable.unwrap();
    const [original, read] = [article.publishedIn()?.content, article.publishedIn(wanted)?.content];
    if (original === undefined || read === undefined) return None;
    const { title, language } = read;
    const askedIn = exam.asksIn(language) ? language : original.language;
    return Some({ exam, contactId, title, language, askedIn, reviewIn: () => ({ id: exam.id, title }), certified: ({ exams }) => exam.certifies && exams.has(exam.id), article });
  }
  const opened = await readableCourse(deps, actor, exam.id, wanted);
  if (opened.isNone()) return None;
  const { course, content: { title, language, articleIds, certificate }, readable } = opened.unwrap();
  const reviewIn = (articleId: string | null): ArticleToReview | null => {
    const article = articleId === null ? undefined : readable.get(articleId);
    return article === undefined ? null : { id: article.id, title: article.title };
  };
  const certified = (progress: LearningProgress): boolean => certificate && (walkOf({ id: course.id, articleIds, asksForExam: true }, readable, progress)?.finishedAt ?? null) !== null;
  return Some({ exam, contactId, title, language, askedIn: exam.asksIn(wanted) ? wanted : course.language, reviewIn, certified });
}

export interface CustomerExam {
  /** That of its article or its course, whose title it has. */
  readonly id: string;
  readonly kind: ExamKind;
  readonly title: string;
  /** The one it asks in, whole: the original when it is not all said, and up to date, in that of the customer (ADR-0172 §6). */
  readonly language: ArticleLanguage;
  /** Which exam it is: what they answer is this one. */
  readonly number: number;
  readonly questionCount: number;
  /** How many right answers it takes. */
  readonly needed: number;
  /** Once they passed it, for good. */
  readonly passedAt: Date | null;
  /** Whether they have a certificate by now (§7): at the end of a course, once nothing is left of it. */
  readonly hasCertificate: boolean;
  /** Which of their attempts comes next. */
  readonly attempt: number;
  readonly attemptsPerDay: number;
  readonly attemptsLeft: number;
  /** When they have one again; `null` while they have one. */
  readonly nextAttemptAt: Date | null;
  /** None once they passed it, nor while no attempt is left. */
  readonly questions: readonly AskedQuestion[];
  /** How their last attempt went. `missed`: the questions that are still asked the way they were, each with where to review it, while they read it. */
  readonly last: (Pick<ExamAttempt, 'answeredAt' | 'right' | 'total' | 'needed' | 'passed'> & { readonly missed: ReadonlyArray<{ readonly text: string; readonly article: ArticleToReview | null }> }) | null;
}

async function viewOf(deps: Pick<CustomerExamsDeps, 'attempts' | 'progress' | 'settings' | 'clock' | 'random'>, { exam, contactId, title, askedIn, reviewIn, certified }: OpenedExam): Promise<CustomerExam> {
  const [{ id, kind, productId, number, attemptsPerDay }, questions] = [exam.toSnapshot(), exam.questionsIn(askedIn)];
  const [attempts, progress] = await Promise.all([deps.attempts.lastOf(id, contactId), deps.progress.of(contactId, [productId])]);
  const [turn, passedAt, last] = [turnOf(attempts, attemptsPerDay, deps.clock.now()), progress.exams.get(id)?.passedAt ?? null, attempts[0]];
  const missedIn = (attempt: ExamAttempt) => questions.filter((question) => attempt.missed.includes(question.id) && question.since <= attempt.number);
  return {
    id,
    kind,
    title,
    language: askedIn,
    number,
    questionCount: questions.length,
    needed: exam.needed,
    passedAt,
    hasCertificate: await givesCertificate(deps.settings, productId, certified(progress)),
    attempt: turn.attempt,
    attemptsPerDay,
    attemptsLeft: turn.left,
    nextAttemptAt: turn.nextAt,
    questions: passedAt !== null || turn.left === 0 ? [] : exam.ask(deps.random, askedIn),
    last:
      last === undefined
        ? null
        : {
            answeredAt: last.answeredAt,
            right: last.right,
            total: last.total,
            needed: last.needed,
            passed: last.passed,
            missed: missedIn(last).map(({ text, reviewArticleId }) => ({ text, article: reviewIn(reviewArticleId) })),
          },
  };
}

/** ADR-0170 §6: the exam as the customer has it now. What is right in it never leaves the API. */
export class GetCustomerExam {
  constructor(private readonly deps: CustomerExamsDeps) {}

  async execute({ actor, examId, language }: { readonly actor: ActorRef; readonly examId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<CustomerExam, ExamNotFoundError>> {
    const opened = await openExam(this.deps, actor, examId, language);
    return opened.isNone() ? Err(new ExamNotFoundError()) : Ok(await viewOf(this.deps, opened.unwrap()));
  }
}

export interface AnswerExamCommand {
  readonly actor: ActorRef;
  readonly examId: string;
  /** Which exam they had open. */
  readonly number: number;
  /** Which of their attempts they were told comes next. */
  readonly attempt: number;
  /** The one they read the academy in. Their attempts are the same in every one, and so is passing it. */
  readonly language?: ArticleLanguage | undefined;
  /** What they chose. It is corrected and forgotten: never kept, nor in an event, an error, a log or a trace. */
  readonly answers: readonly QuestionAnswer[];
}

/** What it takes to correct an attempt and keep how it went, besides showing the exam. */
export interface AnswerExamDeps extends CustomerExamsDeps {
  readonly readers: KnowledgeReaderDirectory;
  readonly ids: IdGenerator;
  readonly unitOfWork: UnitOfWork;
  readonly learningPaths: PathEndingDeps['learningPaths'];
}

export type AnswerExamError = ExamNotFoundError | ExamAlreadyAnsweredError | ExamChangedError | ExamAttemptsExhaustedError;

/**
 * ADR-0170 §5, §6, §10: corrects an attempt and keeps how it went. Passing completes the article, once for every course that has it, or the course, once its articles are completed too; all of it or
 * nothing. An attempt is spent once, whichever tab sent it, and none on an exam that asks something else by now. The product knows them before anything is kept of them.
 */
export class AnswerExam {
  constructor(private readonly deps: AnswerExamDeps) {}

  async execute({ actor, examId, number, attempt, language, answers }: AnswerExamCommand): Promise<Result<CustomerExam, AnswerExamError>> {
    const { attempts, progress, courses, readers, ids, clock, unitOfWork } = this.deps;
    const found = await openExam(this.deps, actor, examId, language);
    if (found.isNone()) return Err(new ExamNotFoundError());
    const opened = found.unwrap();
    const { exam, contactId, article } = opened;
    const [{ id, productId, attemptsPerDay }, at] = [exam.toSnapshot(), clock.now()];
    const [made, did] = await Promise.all([attempts.lastOf(id, contactId), progress.of(contactId, [productId])]);
    const turn = turnOf(made, attemptsPerDay, at);
    if (did.exams.has(id) || attempt < turn.attempt) return Err(new ExamAlreadyAnsweredError());
    if (number !== exam.number || attempt > turn.attempt) return Err(new ExamChangedError());
    if (turn.left === 0) return Err(new ExamAttemptsExhaustedError());

    await readers.markKnownIn(contactId, productId);
    const grade = exam.grade(answers);
    const read = article === undefined ? undefined : readingOf(article, { number: Number.POSITIVE_INFINITY, language }, did);
    // The courses it may finish: its own, or those that have its article.
    const affected = grade.passed ? (await courses.listPublished([productId])).filter((course) => course.id === id || course.articleIds.includes(id)) : [];
    const endings = await endingsOf(this.deps, affected, productId);
    const paths = affected.length === 0 ? [] : await pathEndingsOf(this.deps, productId, new Set(affected.map((course) => course.id)));
    const kept = await unitOfWork.run(async (): Promise<Result<void, ExamAlreadyAnsweredError>> => {
      if (!(await attempts.record({ id: ids.next(), examId: id, contactId, productId, attempt, number, answeredAt: at, ...grade }))) return Err(new ExamAlreadyAnsweredError());
      if (!grade.passed) return Ok(undefined);
      await progress.pass({ id: ids.next(), contactId, productId, examId: id, number, language: opened.language, at });
      if (read !== undefined) await progress.complete({ id: ids.next(), contactId, productId, articleId: id, ...read, at });
      for (const ending of endings) await progress.finish({ ...ending, contactId, at });
      for (const ending of paths) await progress.finishPath({ ...ending, contactId });
      return Ok(undefined);
    });
    return kept.isErr() ? kept : Ok(await viewOf(this.deps, opened));
  }
}
