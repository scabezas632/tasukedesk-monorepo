import type { AcademyArticle as AcademyArticleView, AcademyCourse, AcademyCourseSummary, AcademyLearningPath, AcademyLearningPathSummary, ArticleCompletion, CertificateLook as CertificateLookView, CompleterList, IssuedCertificate as IssuedCertificateView, OfferedExam as OfferedExamView } from '@tasuke/contracts';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { atPortal } from '../../../shared/infrastructure/http/portal-address.js';
import type { IssuedCertificate } from '../../application/certificate-annulment.js';
import type { AcademyArticle, CustomerCourseView, OfferedCourse } from '../../application/customer-courses.js';
import type { CustomerLearningPathView, ListedLearningPath, OfferedLearningPath } from '../../application/customer-learning-paths.js';
import type { CertificateLook } from '../../application/given-certificate.js';
import type { CompleterPage } from '../../application/course-reading.js';
import type { OfferedExam } from '../../application/offered-exam.js';
import type { CompletionState } from '../../domain/learning-progress.js';

export const completionView = ({ completedAt, updated }: CompletionState): ArticleCompletion => ({ completedAt: completedAt.toISOString(), updated });
export const completionOrNull = (completion: CompletionState | null): ArticleCompletion | null => (completion === null ? null : completionView(completion));

export const offeredExamOrNull = (exam: OfferedExam | null): OfferedExamView | null => (exam === null ? null : { ...exam, passedAt: exam.passedAt?.toISOString() ?? null });

/** An article in a list of the academy, with whether the customer completed it. */
export const academyArticle = ({ completion, ...article }: AcademyArticle): AcademyArticleView => ({ ...article, completion: completionOrNull(completion) });
export const academyArticles = (articles: readonly AcademyArticle[]): AcademyArticleView[] => articles.map(academyArticle);

/** `portal` is where it is asked from, when it is a portal of the academy: its page loads the logo from its own address. */
export const certificateLook = ({ design, brand }: CertificateLook, portal?: string): CertificateLookView => ({ design: { ...design, title: { ...design.title } }, brand: { ...brand, logo: atPortal(brand.logo, portal) } });

export const academyCourseSummary = ({ finishedAt, exam, ...course }: OfferedCourse): AcademyCourseSummary => ({ ...course, finishedAt: finishedAt?.toISOString() ?? null, exam: offeredExamOrNull(exam) });

const walkedPath = <T extends OfferedLearningPath>({ finishedAt, ...path }: T) => ({ ...path, finishedAt: finishedAt?.toISOString() ?? null });

export const academyLearningPathSummary = ({ courseIds, ...path }: ListedLearningPath): AcademyLearningPathSummary => ({ ...walkedPath(path), courseIds: [...courseIds] });

export const academyLearningPath = ({ courses, certificateLook: look, ...path }: CustomerLearningPathView, portal?: string): AcademyLearningPath => ({
  ...walkedPath(path),
  certificateLook: look === null ? null : certificateLook(look, portal),
  courses: courses.map(academyCourseSummary),
});

/** A course as a customer goes through it, whole. */
export const academyCourse = ({ articles, sections, finishedAt, exam, certificateLook: look, ...course }: CustomerCourseView, portal?: string): AcademyCourse => ({
  ...course,
  certificateLook: look === null ? null : certificateLook(look, portal),
  finishedAt: finishedAt?.toISOString() ?? null,
  exam: offeredExamOrNull(exam),
  articles: academyArticles(articles),
  sections: sections.map(({ articleIds, ...section }) => ({ ...section, articleIds: [...articleIds] })),
});

/** The certificate of somebody, for the editors (ADR-0170 §7). */
export const issuedCertificate = ({ id, issuedAt, annulment }: IssuedCertificate): IssuedCertificateView => ({
  id,
  issuedAt: issuedAt.toISOString(),
  annulment: annulment === null ? null : { at: annulment.at.toISOString(), reason: annulment.reason },
});

export const completerList = ({ total, people, nextCursor }: CompleterPage): CompleterList => ({
  total,
  items: people.map(({ completedAt, certificate, ...person }) => ({ ...withFrozenMark(person), completedAt: completedAt.toISOString(), certificate: certificate === null ? null : issuedCertificate(certificate) })),
  nextCursor,
});
