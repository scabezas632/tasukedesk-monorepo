import type { AcademyArticle as AcademyArticleView, ArticleCompletion, CompleterList, OfferedExam as OfferedExamView } from '@tasuke/contracts';
import type { AcademyArticle } from '../../application/customer-paths.js';
import type { CompleterPage } from '../../application/learning-path-reading.js';
import type { OfferedExam } from '../../application/offered-exam.js';
import type { CompletionState } from '../../domain/learning-progress.js';

export const completionView = ({ completedAt, updated }: CompletionState): ArticleCompletion => ({ completedAt: completedAt.toISOString(), updated });
export const completionOrNull = (completion: CompletionState | null): ArticleCompletion | null => (completion === null ? null : completionView(completion));

export const offeredExamOrNull = (exam: OfferedExam | null): OfferedExamView | null => (exam === null ? null : { ...exam, passedAt: exam.passedAt?.toISOString() ?? null });

/** The articles of a list of the academy, each with whether the customer completed it. */
export const academyArticles = (articles: readonly AcademyArticle[]): AcademyArticleView[] => articles.map(({ completion, ...article }) => ({ ...article, completion: completionOrNull(completion) }));

export const completerList = ({ total, people, nextCursor }: CompleterPage): CompleterList => ({
  total,
  items: people.map(({ contactId, name, company, completedAt }) => ({ contactId, name, company, completedAt: completedAt.toISOString() })),
  nextCursor,
});
