import type { SuggestableArticle } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import type { CertificateFacts } from './certificate.js';
import type { AskedExam } from './exam.js';
import type { PublishedPath } from './learning-path.repository.js';
import { walkOf } from './learning-progress.js';
import type { LearningProgress, PathWalk } from './learning-progress.js';
import { readIn, readPathIn } from './reading-language.js';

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

/** The language of the last thing they did in a path: read an article of it, or pass its exam. */
function languageOfLast({ articles }: PathWalk, pathId: string, progress: LearningProgress): ArticleLanguage | undefined {
  const pass = progress.exams.get(pathId);
  const did = articles.flatMap(({ id }) => progress.articles.get(id) ?? []).map(({ completedAt, language }) => ({ at: completedAt, language }));
  if (pass !== undefined) did.push({ at: pass.passedAt, language: pass.language });
  return did.reduce<(typeof did)[number] | undefined>((last, one) => (last === undefined || one.at >= last.at ? one : last), undefined)?.language;
}

/**
 * ADR-0170 §7: what somebody did that gives a certificate now: they passed the exam of an article, or finished a path. Whoever did it before it gave one has it too. It is dated the day it was
 * all done, names the exam they passed, and is titled in the language they earned it in (ADR-0172 §5).
 */
export function earnedCertificates({ names, articles, certifying, paths, exams }: CertifyingAcademy, progress: LearningProgress): readonly EarnedCertificate[] {
  return [...names].flatMap(([productId, academyName]) => {
    const read = articles.get(productId) ?? [];
    const readable = new Map(read.map((article) => [article.id, article]));
    const ofArticles = read.flatMap((article): EarnedCertificate[] => {
      const { id } = article;
      const pass = certifying.has(id) ? progress.exams.get(id) : undefined;
      return pass === undefined ? [] : [{ productId, kind: 'ARTICLE', subjectId: id, title: readIn(article, pass.language).title, academyName, examNumber: pass.number, earnedAt: pass.passedAt }];
    });
    const ofPaths = paths.flatMap((path): EarnedCertificate[] => {
      if (path.productId !== productId || !path.certificate) return [];
      const [walk, pass] = [walkOf({ ...path, asksForExam: exams.has(path.id) }, readable, progress), progress.exams.get(path.id)];
      const finishedAt = walk?.finishedAt ?? null;
      if (walk === null || finishedAt === null) return [];
      const earnedAt = pass !== undefined && pass.passedAt > finishedAt ? pass.passedAt : finishedAt;
      return [{ productId, kind: 'PATH', subjectId: path.id, title: readPathIn(path, languageOfLast(walk, path.id, progress)).title, academyName, examNumber: pass?.number ?? null, earnedAt }];
    });
    return [...ofArticles, ...ofPaths];
  });
}
