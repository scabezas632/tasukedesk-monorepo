import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ArticleLanguage } from '../domain/article.js';
import { LearningPathNotFoundError } from '../domain/learning-path.errors.js';
import type { LearningPathRepository, PublishedLearningPath } from '../domain/learning-path.repository.js';
import { pathWalkOf } from '../domain/learning-progress.js';
import type { LearningProgress } from '../domain/learning-progress.js';
import { courseToldIn, readCourseIn, readIn } from '../domain/reading-language.js';
import { byTitle } from '../domain/topic-shelves.js';
import { totalMinutes } from './article-lengths.js';
import type { ArticleLengths } from './article-lengths.js';
import { minutesIn, offeredCourses, progressOf, stageOf } from './customer-courses.js';
import type { CustomerCoursesDeps, OfferedCourse } from './customer-courses.js';
import { certificateLookOf } from './given-certificate.js';
import type { CertificateLook } from './given-certificate.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

/** A path before opening it. */
export interface OfferedLearningPath {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly language: ArticleLanguage;
  readonly courseCount: number;
  /** What those courses take (ADR-0178 §1). */
  readonly minutes: number;
  readonly completedCount: number;
  readonly finishedAt: Date | null;
  /** Whether finishing it gives a certificate, apart from those of its courses. */
  readonly givesCertificate: boolean;
}

/** One of those the academy lists: which of its courses are in it, in the order of the path, for «Mi avance» of a portal (ADR-0186). */
export interface ListedLearningPath extends OfferedLearningPath {
  readonly courseIds: readonly string[];
}

export interface CustomerLearningPathView extends OfferedLearningPath {
  /** How the certificate it gives looks; `null` when it gives none. */
  readonly certificateLook: CertificateLook | null;
  /** In the order of the path, which guides and does not block. */
  readonly courses: readonly OfferedCourse[];
}

/** In the middle of it: they began one of its courses. */
const stageOfPath = ({ finishedAt, courses }: { readonly finishedAt: Date | null; readonly courses: readonly OfferedCourse[] }): number => (finishedAt !== null ? 2 : courses.some((course) => stageOf(course) !== 1) ? 0 : 1);

/**
 * ADR-0177 §3: the paths with a course to take, told in the language of their words, with their courses as the customer goes through them (`courses`, those they see). The ones in the middle go
 * first and the finished ones last, then by title, as courses do.
 */
export function offeredLearningPaths(
  paths: readonly PublishedLearningPath[],
  courses: readonly OfferedCourse[],
  names: ReadonlyMap<string, string>,
  progress: LearningProgress,
): ReadonlyArray<{ readonly offered: OfferedLearningPath; readonly productId: string; readonly courses: readonly OfferedCourse[] }> {
  const offered = new Map(courses.map((course) => [course.id, course]));
  return paths
    .flatMap(({ id, productId, title, description, language, certificate, courseIds }) => {
      const walk = pathWalkOf(id, courseIds.flatMap((courseId) => offered.get(courseId) ?? []), progress);
      if (walk === null) return [];
      const { completedCount, finishedAt } = walk;
      return [{ offered: { id, title, description, language, courseCount: walk.courses.length, minutes: totalMinutes(walk.courses, ({ minutes }) => minutes), completedCount, finishedAt, givesCertificate: certificate && names.has(productId) }, productId, courses: walk.courses }];
    })
    .sort((a, b) => stageOfPath({ ...a.offered, courses: a.courses }) - stageOfPath({ ...b.offered, courses: b.courses }) || byTitle(a.offered, b.offered));
}

export interface CustomerLearningPathDeps extends Pick<CustomerCoursesDeps, 'articles' | 'customers'> {
  readonly courses: Pick<CustomerCoursesDeps['courses'], 'listPublished'>;
  readonly exams: Pick<CustomerCoursesDeps['exams'], 'askedOfCourses'>;
  readonly learningPaths: Pick<LearningPathRepository, 'listPublished' | 'findById'>;
  readonly progress: Pick<LearningProgressStore, 'of'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'of'>;
  readonly appearances: KnowledgeAppearanceDirectory;
  readonly lengths: Pick<ArticleLengths, 'minutesOf'>;
}

/** ADR-0177 §3: a path the customer opens. One they do not read, or with no course to take, is the same not found. */
export class GetCustomerLearningPath {
  constructor(private readonly deps: CustomerLearningPathDeps) {}

  async execute({ actor, learningPathId, language }: { readonly actor: ActorRef; readonly learningPathId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<CustomerLearningPathView, LearningPathNotFoundError>> {
    const found = await this.deps.learningPaths.findById(learningPathId);
    if (found.isNone()) return Err(new LearningPathNotFoundError());
    const path = found.unwrap();
    const { id, productId } = path;
    if (!path.isPublished || !(await this.deps.customers.reads(actor, productId))) return Err(new LearningPathNotFoundError());
    const [articles, courses, exams, names, progress] = await Promise.all([
      this.deps.articles.listPublished(productId),
      this.deps.courses.listPublished([productId]),
      this.deps.exams.askedOfCourses([productId]),
      this.deps.settings.academyNames([productId]),
      progressOf(this.deps.progress, actor, [productId]),
    ]);
    const content = readCourseIn(path.toSnapshot().content, language);
    const read = articles.map((article) => readIn(article, language));
    const inPath = courses.filter((course) => content.courseIds.includes(course.id));
    const giving = { names, exams, articles: new Map([[productId, read]]), courses: inPath.map((course) => courseToldIn(course, language)), minutesOf: await minutesIn(this.deps.lengths, [productId], inPath, read) };
    const [opened] = offeredLearningPaths([{ id, productId, ...content }], offeredCourses(giving, progress).courses, names, progress);
    if (opened === undefined) return Err(new LearningPathNotFoundError());
    const certificateLook = await certificateLookOf(this.deps, productId, opened.offered.givesCertificate);
    return Ok({ ...opened.offered, certificateLook, courses: opened.courses });
  }
}
