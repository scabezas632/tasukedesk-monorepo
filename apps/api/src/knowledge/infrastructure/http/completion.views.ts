import type { AcademyArticle as AcademyArticleView, AcademyPath, ArticleCompletion, CompleterList, IssuedCertificate as IssuedCertificateView, OfferedExam as OfferedExamView } from '@tasuke/contracts';
import type { IssuedCertificate } from '../../application/certificate-annulment.js';
import type { AcademyArticle, CustomerPathView } from '../../application/customer-paths.js';
import type { CompleterPage } from '../../application/learning-path-reading.js';
import type { OfferedExam } from '../../application/offered-exam.js';
import type { CertificateDesign } from '../../domain/certificate-design.js';
import type { CompletionState } from '../../domain/learning-progress.js';

export const completionView = ({ completedAt, updated }: CompletionState): ArticleCompletion => ({ completedAt: completedAt.toISOString(), updated });
export const completionOrNull = (completion: CompletionState | null): ArticleCompletion | null => (completion === null ? null : completionView(completion));

export const offeredExamOrNull = (exam: OfferedExam | null): OfferedExamView | null => (exam === null ? null : { ...exam, passedAt: exam.passedAt?.toISOString() ?? null });

/** An article in a list of the academy, with whether the customer completed it. */
export const academyArticle = ({ completion, ...article }: AcademyArticle): AcademyArticleView => ({ ...article, completion: completionOrNull(completion) });
export const academyArticles = (articles: readonly AcademyArticle[]): AcademyArticleView[] => articles.map(academyArticle);

export const certificateDesign = (design: CertificateDesign): NonNullable<AcademyPath['certificateDesign']> => ({ ...design, title: { ...design.title } });

/** A path as a customer goes through it, whole. */
export const academyPath = ({ articles, finishedAt, exam, certificateDesign: design, ...path }: CustomerPathView): AcademyPath => ({
  ...path,
  certificateDesign: design === null ? null : certificateDesign(design),
  finishedAt: finishedAt?.toISOString() ?? null,
  exam: offeredExamOrNull(exam),
  articles: academyArticles(articles),
});

/** The certificate of somebody, for the editors (ADR-0170 §7). */
export const issuedCertificate = ({ id, issuedAt, annulment }: IssuedCertificate): IssuedCertificateView => ({
  id,
  issuedAt: issuedAt.toISOString(),
  annulment: annulment === null ? null : { at: annulment.at.toISOString(), reason: annulment.reason },
});

export const completerList = ({ total, people, nextCursor }: CompleterPage): CompleterList => ({
  total,
  items: people.map(({ contactId, name, company, completedAt, certificate }) => ({ contactId, name, company, completedAt: completedAt.toISOString(), certificate: certificate === null ? null : issuedCertificate(certificate) })),
  nextCursor,
});
