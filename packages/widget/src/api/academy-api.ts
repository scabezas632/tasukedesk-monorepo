import type {
  Academy,
  AcademyCourse,
  AcademyLearningPath,
  AcademySection,
  AnswerExamRequest,
  ArticleLanguage,
  ArticleCompletion,
  CompanyPerson,
  CompanyPersonList,
  CompanySubject,
  CompanySubjectList,
  CustomerCertificate,
  CustomerExam,
  FoundArticle,
  OfferedCertificateList,
} from '@tasuke/sdk';
import type { WidgetApi } from './widget-api.js';

// What only `<tasuke-academy>` asks for (ADR-0170 §8), apart from `WidgetApi` so that the widget's file does not carry it.

/** Without a language the API answers the original (ADR-0172 §9). */
const inLanguage = (language: ArticleLanguage | undefined): { readonly language?: ArticleLanguage } => (language === undefined ? {} : { language });

/** The academy of the customer's product or group: its name, its courses, the one they go on with, and its sections with how many articles each has. */
export const readAcademy = (api: WidgetApi, language?: ArticleLanguage): Promise<Academy> => api.request((client) => client.customerAcademyHome(inLanguage(language)));

/** All the articles of a section, by topic. */
export const readSection = (api: WidgetApi, sectionId: string, language?: ArticleLanguage): Promise<AcademySection> => api.request((client) => client.customerAcademySection(sectionId, inLanguage(language)));

/** A course, with the articles the customer goes through and how far they are (ADR-0170 §5). */
export const readCourse = (api: WidgetApi, courseId: string, language?: ArticleLanguage): Promise<AcademyCourse> => api.request((client) => client.customerAcademyCourse(courseId, inLanguage(language)));

/** The bytes of the image that was uploaded for a course (ADR-0182 §2). Like those of an article, the route asks for the token. */
export const readCourseImage = (api: WidgetApi, courseId: string, imageId: string): Promise<Blob> => api.request((client) => client.customerAcademyCourseImage(courseId, imageId));

/** A path, with the summaries of its courses in order (ADR-0177 §4). */
export const readLearningPath = (api: WidgetApi, pathId: string, language?: ArticleLanguage): Promise<AcademyLearningPath> => api.request((client) => client.customerAcademyLearningPath(pathId, inLanguage(language)));

/** «Marcar como leído»: the customer completed the publication of the article they read. */
export const completeArticle = (api: WidgetApi, articleId: string, number: number, language?: ArticleLanguage): Promise<ArticleCompletion> =>
  api.request((client) => client.customerArticlesComplete(articleId, { number, ...inLanguage(language) }));

/** The exam of an article, or of a course, by the id of either (ADR-0170 §6): what is asked, never what is right. */
export const readExam = (api: WidgetApi, id: string, language?: ArticleLanguage): Promise<CustomerExam> => api.request((client) => client.customerExamsRead(id, inLanguage(language)));

/** Sends an attempt, which the API corrects: the exam as it is left. */
export const answerExam = (api: WidgetApi, id: string, attempt: AnswerExamRequest): Promise<CustomerExam> => api.request((client) => client.customerExamsAnswer(id, attempt));

/** «Mis certificados» (ADR-0170 §7), the last one first. */
export const readCertificates = (api: WidgetApi): Promise<OfferedCertificateList> => api.request((client) => client.customerCertificatesList());

/** The certificate of an article, or of a course, by the id of either. The first time issues it. */
export const openCertificate = (api: WidgetApi, id: string): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesOpen(id));

/** Issues it again with the name their product sends now. */
export const correctCertificate = (api: WidgetApi, id: string): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesCorrect(id));

/** «Es público» (§7), or private again. */
export const shareCertificate = (api: WidgetApi, id: string, shared: boolean): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesShare(id, { shared }));

/** A page of people, as many as the API gives at once: most companies fit. `cursor`: the one of the page before. */
const peopleAfter = (cursor: string | undefined): { readonly limit: number; readonly cursor?: string } => ({ limit: 100, ...(cursor === undefined ? {} : { cursor }) });

/** «Avance de tu empresa» (ADR-0170 §10): who of the customer's company completed or passed something, by name. */
export const readCompanyPeople = (api: WidgetApi, cursor?: string): Promise<CompanyPersonList> => api.request((client) => client.customerCompanyProgressPeople(peopleAfter(cursor)));

/** What one of them completed and passed, and when. */
export const readCompanyPerson = (api: WidgetApi, id: string, language?: ArticleLanguage): Promise<CompanyPerson> => api.request((client) => client.customerCompanyProgressPerson(id, inLanguage(language)));

/** The same by course and by article: each that somebody of them completed or passed. */
export const readCompanySubjects = (api: WidgetApi, language?: ArticleLanguage): Promise<CompanySubjectList> => api.request((client) => client.customerCompanyProgressSubjects(inLanguage(language)));

/** Who completed or passed one of those, and when, by name. */
export const readCompanySubject = (api: WidgetApi, id: string, cursor?: string, language?: ArticleLanguage): Promise<CompanySubject> =>
  api.request((client) => client.customerCompanyProgressSubject(id, { ...peopleAfter(cursor), ...inLanguage(language) }));

/** The articles that have the words, the best first, each with the piece of it that says them. The words go in the body: the API neither keeps nor logs them. */
export const searchArticles = async (api: WidgetApi, words: string, language: ArticleLanguage): Promise<readonly FoundArticle[]> =>
  (await api.request((client) => client.customerAcademySearch({ q: words, language }))).items;
