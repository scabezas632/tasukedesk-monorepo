import type { Academy, AcademyArticle, AcademyPath, AcademySection, AnswerExamRequest, ArticleCompletion, CompanyPerson, CompanyPersonList, CustomerCertificate, CustomerExam, OfferedCertificateList } from '@tasuke/sdk';
import type { Locale } from '../i18n/messages.js';
import type { WidgetApi } from './widget-api.js';

// What only `<tasuke-academy>` asks for (ADR-0170 §8), apart from `WidgetApi` so that the widget's file does not carry it.

/** The academy of the customer's product or group: its name, its paths and, by section, the first articles of each. */
export const readAcademy = (api: WidgetApi): Promise<Academy> => api.request((client) => client.customerAcademyHome());

/** All the articles of a section, by topic. */
export const readSection = (api: WidgetApi, sectionId: string): Promise<AcademySection> => api.request((client) => client.customerAcademySection(sectionId));

/** A path, with the articles the customer goes through and how far they are (ADR-0170 §5). */
export const readPath = (api: WidgetApi, pathId: string): Promise<AcademyPath> => api.request((client) => client.customerAcademyPath(pathId));

/** «Marcar como leído»: the customer completed the publication of the article they read. */
export const completeArticle = (api: WidgetApi, articleId: string, number: number): Promise<ArticleCompletion> => api.request((client) => client.customerArticlesComplete(articleId, { number }));

/** The exam of an article, or of a path, by the id of either (ADR-0170 §6): what is asked, never what is right. */
export const readExam = (api: WidgetApi, id: string): Promise<CustomerExam> => api.request((client) => client.customerExamsRead(id));

/** Sends an attempt, which the API corrects: the exam as it is left. */
export const answerExam = (api: WidgetApi, id: string, attempt: AnswerExamRequest): Promise<CustomerExam> => api.request((client) => client.customerExamsAnswer(id, attempt));

/** «Mis certificados» (ADR-0170 §7), the last one first. */
export const readCertificates = (api: WidgetApi): Promise<OfferedCertificateList> => api.request((client) => client.customerCertificatesList());

/** The certificate of an article, or of a path, by the id of either. The first time issues it. */
export const openCertificate = (api: WidgetApi, id: string): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesOpen(id));

/** Issues it again with the name their product sends now. */
export const correctCertificate = (api: WidgetApi, id: string): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesCorrect(id));

/** «Hacer público mi certificado» (§7), or private again. */
export const shareCertificate = (api: WidgetApi, id: string, shared: boolean): Promise<CustomerCertificate> => api.request((client) => client.customerCertificatesShare(id, { shared }));

/** As many as the API gives at once: most companies fit. */
const PEOPLE_IN_PAGE = 100;

/** «Avance de tu empresa» (ADR-0170 §10): who of the customer's company completed or passed something, by name. `cursor`: the one of the page before. */
export const readCompanyPeople = (api: WidgetApi, cursor?: string): Promise<CompanyPersonList> =>
  api.request((client) => client.customerCompanyProgressPeople({ limit: PEOPLE_IN_PAGE, ...(cursor === undefined ? {} : { cursor }) }));

/** What one of them completed and passed, and when. */
export const readCompanyPerson = (api: WidgetApi, id: string): Promise<CompanyPerson> => api.request((client) => client.customerCompanyProgressPerson(id));

/** The articles that have the words, the best first. The words go in the body: the API neither keeps nor logs them. */
export const searchArticles = async (api: WidgetApi, words: string, language: Locale): Promise<readonly AcademyArticle[]> =>
  (await api.request((client) => client.customerAcademySearch({ q: words, language }))).items;
