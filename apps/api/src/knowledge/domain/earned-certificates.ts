import type { SuggestableArticle } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import type { CertificateFacts } from './certificate.js';
import type { AskedExam } from './exam.js';
import type { PublishedCourse } from './course.repository.js';
import type { PublishedLearningPath } from './learning-path.repository.js';
import { pathWalkOf, walkOf } from './learning-progress.js';
import type { LearningProgress, CourseWalk } from './learning-progress.js';
import { readIn, readCourseIn } from './reading-language.js';

/** A certificate somebody may have, whether it was issued or not: all it says but whose it is, and what day it was where the product is. */
export type EarnedCertificate = Omit<CertificateFacts, 'contactId' | 'name' | 'earnedOn' | 'signature'>;

/** The academies of some products as their customers see them now, by what gives a certificate in them. */
export interface CertifyingAcademy {
  /** What each is called. One without a name gives none (ADR-0170 §8). */
  readonly names: ReadonlyMap<string, string>;
  /** What is read in each. */
  readonly articles: ReadonlyMap<string, readonly SuggestableArticle[]>;
  /** The articles whose exam gives one. */
  readonly certifying: ReadonlySet<string>;
  readonly courses: readonly PublishedCourse[];
  /** The exams those courses end with, by the id of the course. */
  readonly exams: ReadonlyMap<string, AskedExam>;
  readonly learningPaths: readonly PublishedLearningPath[];
}

/** A course as they went through it, by its id. */
type WalkedCourse = CourseWalk & { readonly id: string };

/** The language of the last thing they did in one or several courses: read an article of them, or pass their exam. */
function languageOfLast(walks: readonly WalkedCourse[], progress: LearningProgress): ArticleLanguage | undefined {
  const did = walks.flatMap(({ id, articles }) => {
    const pass = progress.exams.get(id);
    const read = articles.flatMap((article) => progress.articles.get(article.id) ?? []).map(({ completedAt, language }) => ({ at: completedAt, language }));
    return pass === undefined ? read : [...read, { at: pass.passedAt, language: pass.language }];
  });
  return did.reduce<(typeof did)[number] | undefined>((last, one) => (last === undefined || one.at >= last.at ? one : last), undefined)?.language;
}

/**
 * ADR-0170 §7, ADR-0177 §3: what somebody did that gives a certificate now: they passed the exam of an article, or finished a course or a path of courses. Whoever did it before it gave one has it
 * too. It is dated the day it was all done, names the exam they passed, and is titled in the language they earned it in (ADR-0172 §5). That of a path does not depend on those of its courses.
 */
export function earnedCertificates({ names, articles, certifying, courses, exams, learningPaths }: CertifyingAcademy, progress: LearningProgress): readonly EarnedCertificate[] {
  return [...names].flatMap(([productId, academyName]) => {
    const read = articles.get(productId) ?? [];
    const readable = new Map(read.map((article) => [article.id, article]));
    const ofArticles = read.flatMap((article): EarnedCertificate[] => {
      const { id } = article;
      const pass = certifying.has(id) ? progress.exams.get(id) : undefined;
      return pass === undefined ? [] : [{ productId, kind: 'ARTICLE', subjectId: id, title: readIn(article, pass.language).title, academyName, examNumber: pass.number, earnedAt: pass.passedAt }];
    });
    const walked = new Map(
      courses.flatMap((course) => {
        if (course.productId !== productId) return [];
        const walk = walkOf({ ...course, asksForExam: exams.has(course.id) }, readable, progress);
        return walk === null ? [] : [[course.id, { ...walk, id: course.id, course }] as const];
      }),
    );
    const forCourses = [...walked.values()].flatMap((walk): EarnedCertificate[] => {
      const { course, finishedAt } = walk;
      if (!course.certificate || finishedAt === null) return [];
      const pass = progress.exams.get(course.id);
      const earnedAt = pass !== undefined && pass.passedAt > finishedAt ? pass.passedAt : finishedAt;
      return [{ productId, kind: 'COURSE', subjectId: course.id, title: readCourseIn(course, languageOfLast([walk], progress)).title, academyName, examNumber: pass?.number ?? null, earnedAt }];
    });
    const forPaths = learningPaths.flatMap((path): EarnedCertificate[] => {
      if (path.productId !== productId || !path.certificate) return [];
      const walk = pathWalkOf(path.id, path.courseIds.flatMap((id) => walked.get(id) ?? []), progress);
      if (walk === null || walk.finishedAt === null) return [];
      return [{ productId, kind: 'PATH', subjectId: path.id, title: readCourseIn(path, languageOfLast(walk.courses, progress)).title, academyName, examNumber: null, earnedAt: walk.finishedAt }];
    });
    return [...ofArticles, ...forCourses, ...forPaths];
  });
}
