import type { SuggestableArticle } from './article.repository.js';
import type { CertificateFacts } from './certificate.js';
import type { AskedExam } from './exam.js';
import type { PublishedPath } from './learning-path.repository.js';
import { walkOf } from './learning-progress.js';
import type { LearningProgress } from './learning-progress.js';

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
  readonly paths: readonly PublishedPath[];
  /** The exams those paths end with, by the id of the path. */
  readonly exams: ReadonlyMap<string, AskedExam>;
}

/**
 * ADR-0170 §7: what somebody did that gives a certificate now: they passed the exam of an article, or finished a path. Whoever did it before it gave one has it too. It is dated the day it was
 * all done, and names the exam they passed.
 */
export function earnedCertificates({ names, articles, certifying, paths, exams }: CertifyingAcademy, progress: LearningProgress): readonly EarnedCertificate[] {
  return [...names].flatMap(([productId, academyName]) => {
    const read = articles.get(productId) ?? [];
    const readable = new Map(read.map((article) => [article.id, article]));
    const ofArticles = read.flatMap(({ id, title }): EarnedCertificate[] => {
      const pass = certifying.has(id) ? progress.exams.get(id) : undefined;
      return pass === undefined ? [] : [{ productId, kind: 'ARTICLE', subjectId: id, title, academyName, examNumber: pass.number, earnedAt: pass.passedAt }];
    });
    const ofPaths = paths.flatMap((path): EarnedCertificate[] => {
      if (path.productId !== productId || !path.certificate) return [];
      const [finishedAt, pass] = [walkOf({ ...path, asksForExam: exams.has(path.id) }, readable, progress)?.finishedAt ?? null, progress.exams.get(path.id)];
      if (finishedAt === null) return [];
      const earnedAt = pass !== undefined && pass.passedAt > finishedAt ? pass.passedAt : finishedAt;
      return [{ productId, kind: 'PATH', subjectId: path.id, title: path.title, academyName, examNumber: pass?.number ?? null, earnedAt }];
    });
    return [...ofArticles, ...ofPaths];
  });
}
