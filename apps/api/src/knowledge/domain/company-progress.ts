import type { CertifyingAcademy } from './earned-certificates.js';
import { walkOf } from './learning-progress.js';
import type { LearningProgress } from './learning-progress.js';
import { byTitle } from './topic-shelves.js';

/** The academies of some products as their customers see them now. */
export type OfferedAcademy = Pick<CertifyingAcademy, 'articles' | 'paths' | 'exams'>;

/** What somebody did of an article or of a path: that they completed it, that they passed its exam, or both, and when. One of the two days is always there. */
export interface Accomplishment {
  readonly id: string;
  readonly title: string;
  readonly completedAt: Date | null;
  readonly passedAt: Date | null;
}

export interface Accomplishments {
  readonly paths: readonly Accomplishment[];
  readonly articles: readonly Accomplishment[];
}

const lastOf = ({ completedAt, passedAt }: Accomplishment): number => Math.max(completedAt?.getTime() ?? 0, passedAt?.getTime() ?? 0);
const lastFirst = (a: Accomplishment, b: Accomplishment): number => lastOf(b) - lastOf(a) || byTitle(a, b);

/**
 * ADR-0170 §10: «Su empresa ve qué completó o aprobó, y cuándo», the last one first, of what the customers read now. Nothing else of what a person did leaves here: neither which publication or
 * exam it was, nor what they are in the middle of. An exam they passed stays passed, also while nobody is asked for it (§6).
 */
export function accomplishmentsOf({ articles, paths, exams }: OfferedAcademy, progress: LearningProgress): Accomplishments {
  const readable = new Map([...articles.values()].flat().map((article) => [article.id, article]));
  const did = ({ id, title }: { readonly id: string; readonly title: string }, completedAt: Date | null): readonly Accomplishment[] => {
    const passedAt = progress.exams.get(id)?.passedAt ?? null;
    return completedAt === null && passedAt === null ? [] : [{ id, title, completedAt, passedAt }];
  };
  const alongPaths = paths.flatMap((path) => {
    const walk = walkOf({ ...path, asksForExam: exams.has(path.id) }, readable, progress);
    return walk === null ? [] : did(path, walk.finishedAt);
  });
  const ofArticles = [...readable.values()].flatMap((article) => did(article, progress.articles.get(article.id)?.completedAt ?? null));
  return { paths: alongPaths.sort(lastFirst), articles: ofArticles.sort(lastFirst) };
}

/** An article or a path that somebody of a company completed or passed the exam of. */
export interface CompletedSubject {
  readonly kind: 'ARTICLE' | 'PATH';
  readonly id: string;
  readonly title: string;
  /** How many people completed it, and how many passed its exam. */
  readonly completedCount: number;
  readonly passedCount: number;
  /** The last day any of them did. */
  readonly lastAt: Date;
}

function summedUp(kind: CompletedSubject['kind'], did: readonly Accomplishment[]): readonly CompletedSubject[] {
  const subjects = new Map<string, CompletedSubject>();
  for (const one of did) {
    const { completedCount, passedCount, lastAt } = subjects.get(one.id) ?? { completedCount: 0, passedCount: 0, lastAt: new Date(0) };
    const counted = { completedCount: completedCount + Number(one.completedAt !== null), passedCount: passedCount + Number(one.passedAt !== null) };
    subjects.set(one.id, { kind, id: one.id, title: one.title, ...counted, lastAt: new Date(Math.max(lastAt.getTime(), lastOf(one))) });
  }
  return [...subjects.values()].sort(byTitle);
}

/** ADR-0170 §10: the same facts by what was done, the paths first and each kind by title. What nobody did is not among them. */
export const subjectsOf = (everybody: readonly Accomplishments[]): readonly CompletedSubject[] => [
  ...summedUp('PATH', everybody.flatMap(({ paths }) => paths)),
  ...summedUp('ARTICLE', everybody.flatMap(({ articles }) => articles)),
];

/** The last day they completed or passed anything; `null` when they did not. */
export function lastDayOf({ paths, articles }: Accomplishments): Date | null {
  const days = [...paths, ...articles].map(lastOf);
  return days.length === 0 ? null : new Date(Math.max(...days));
}
