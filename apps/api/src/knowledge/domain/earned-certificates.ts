import type { SuggestableArticle } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import type { CertificateFacts } from './certificate.js';
import type { AskedExam } from './exam.js';
import type { PublishedCourse } from './course.repository.js';
import { walkOf } from './learning-progress.js';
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
}

/** The language of the last thing they did in a course: read an article of it, or pass its exam. */
function languageOfLast({ articles }: CourseWalk, courseId: string, progress: LearningProgress): ArticleLanguage | undefined {
  const pass = progress.exams.get(courseId);
  const did = articles.flatMap(({ id }) => progress.articles.get(id) ?? []).map(({ completedAt, language }) => ({ at: completedAt, language }));
  if (pass !== undefined) did.push({ at: pass.passedAt, language: pass.language });
  return did.reduce<(typeof did)[number] | undefined>((last, one) => (last === undefined || one.at >= last.at ? one : last), undefined)?.language;
}

/**
 * ADR-0170 §7: what somebody did that gives a certificate now: they passed the exam of an article, or finished a course. Whoever did it before it gave one has it too. It is dated the day it was
 * all done, names the exam they passed, and is titled in the language they earned it in (ADR-0172 §5).
 */
export function earnedCertificates({ names, articles, certifying, courses, exams }: CertifyingAcademy, progress: LearningProgress): readonly EarnedCertificate[] {
  return [...names].flatMap(([productId, academyName]) => {
    const read = articles.get(productId) ?? [];
    const readable = new Map(read.map((article) => [article.id, article]));
    const ofArticles = read.flatMap((article): EarnedCertificate[] => {
      const { id } = article;
      const pass = certifying.has(id) ? progress.exams.get(id) : undefined;
      return pass === undefined ? [] : [{ productId, kind: 'ARTICLE', subjectId: id, title: readIn(article, pass.language).title, academyName, examNumber: pass.number, earnedAt: pass.passedAt }];
    });
    const forCourses = courses.flatMap((course): EarnedCertificate[] => {
      if (course.productId !== productId || !course.certificate) return [];
      const [walk, pass] = [walkOf({ ...course, asksForExam: exams.has(course.id) }, readable, progress), progress.exams.get(course.id)];
      const finishedAt = walk?.finishedAt ?? null;
      if (walk === null || finishedAt === null) return [];
      const earnedAt = pass !== undefined && pass.passedAt > finishedAt ? pass.passedAt : finishedAt;
      return [{ productId, kind: 'COURSE', subjectId: course.id, title: readCourseIn(course, languageOfLast(walk, course.id, progress)).title, academyName, examNumber: pass?.number ?? null, earnedAt }];
    });
    return [...ofArticles, ...forCourses];
  });
}
