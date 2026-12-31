import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AcademySectionNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import { earnedCertificates } from '../domain/earned-certificates.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CourseRepository, PublishedCourse } from '../domain/course.repository.js';
import { MAX_FOUND_COURSES, searchCourses } from '../domain/course-search.js';
import type { FoundCourse } from '../domain/course-search.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { courseToldIn, readCourseIn } from '../domain/reading-language.js';
import { articlesOn } from '../domain/topic-shelves.js';
import { librariesOf, sectionsOf } from './academy-sections.js';
import { showingCompanyTo } from './company-progress.js';
import { heldBy } from './customer-certificates.js';
import type { ArticleLengths } from './article-lengths.js';
import { inAcademy, minutesIn, offeredCourses, progressOf } from './customer-courses.js';
import type { AcademyArticle, CustomerCourseView, OfferedCourse } from './customer-courses.js';
import { offeredLearningPaths } from './customer-learning-paths.js';
import type { ListedLearningPath } from './customer-learning-paths.js';
import { certificateLookOf } from './given-certificate.js';
import type { ArticleSearch, QuotedArticle } from './ports/article-search.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

/** How many articles of each section the home names. */
export const MAX_NAMED_ARTICLES = 3;

export interface AcademyDeps {
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'of' | 'showingCompanyProgress'>;
  readonly appearances: KnowledgeAppearanceDirectory;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>;
  readonly topics: KnowledgeTopicDirectory;
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfCourses' | 'certifyingArticles'>;
  readonly learningPaths: Pick<LearningPathRepository, 'listPublished'>;
  readonly progress: Pick<LearningProgressStore, 'of'>;
  readonly certificates: Pick<CertificateRepository, 'listOf'>;
  readonly lengths: Pick<ArticleLengths, 'minutesOf'>;
}

export interface AcademyView {
  /** The one its product gave it (§8). `null` while it has none, and for a group, which has several. */
  readonly name: string | null;
  /** Those of every product they read. */
  readonly courses: readonly OfferedCourse[];
  /** The one of them they go on with, whole; `null` when none is left. */
  readonly current: CustomerCourseView | null;
  /** Their paths of courses, of every product they read (ADR-0177 §3). */
  readonly learningPaths: readonly ListedLearningPath[];
  readonly sections: ReadonlyArray<{
    readonly id: string;
    readonly label: string | null;
    readonly articleCount: number;
    /** The first of them, by title, by which a customer tells what the section is about (ADR-0187). */
    readonly first: ReadonlyArray<Pick<AcademyArticle, 'id' | 'title' | 'language' | 'hasVideo'>>;
  }>;
  /** How many there are in «Mis certificados» (§8), which is not told of while it is empty. */
  readonly certificateCount: number;
  /** Whether they see what the people of their company completed and passed (§10). */
  readonly companyProgress: boolean;
}

/** ADR-0170 §2, §5, §8: what a customer finds when they open the academy: its courses, the one they go on with, and its sections with something to read. */
export class GetAcademy {
  constructor(private readonly deps: AcademyDeps) {}

  async execute({ actor, language }: { readonly actor: ActorRef; readonly language?: ArticleLanguage | undefined }): Promise<AcademyView> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return { name: null, courses: [], current: null, learningPaths: [], sections: [], certificateCount: 0, companyProgress: false };
    const academy = found.unwrap();
    const { productIds, aliases } = academy;
    const [productId] = aliases === undefined ? productIds : [];
    const [names, libraries, courses, exams, certifying, progress, issued, showingCompany, paths] = await Promise.all([
      this.deps.settings.academyNames(productIds),
      librariesOf(this.deps, productIds, language),
      this.deps.courses.listPublished(productIds).then((published) => published.map((course) => courseToldIn(course, language))),
      this.deps.exams.askedOfCourses(productIds),
      this.deps.exams.certifyingArticles(productIds),
      progressOf(this.deps.progress, actor, productIds),
      actor.type === 'CONTACT' ? this.deps.certificates.listOf(actor.contactId, productIds) : [],
      showingCompanyTo(this.deps.settings, actor, productIds),
      this.deps.learningPaths.listPublished(productIds).then((published) => published.map((path) => readCourseIn(path, language))),
    ]);
    const giving = { names, articles: new Map([...libraries].map(([id, { articles }]) => [id, articles])), certifying, courses, exams, learningPaths: paths };
    const minutesOf = await minutesIn(this.deps.lengths, productIds, courses, [...giving.articles.values()].flat());
    const offered = offeredCourses({ ...giving, minutesOf }, progress);
    let current: CustomerCourseView | null = null;
    if (offered.current !== null) {
      const { productId: of, ...course } = offered.current;
      current = { ...course, certificateLook: await certificateLookOf(this.deps, of, course.givesCertificate) };
    }
    return {
      name: productId === undefined ? null : (names.get(productId) ?? null),
      courses: offered.courses,
      current,
      learningPaths: offeredLearningPaths(paths, offered.courses, names, progress).map((path) => ({ ...path.offered, courseIds: path.courses.map(({ id }) => id) })),
      sections: sectionsOf(libraries, academy).map(({ id, label, shelves }) => {
        const inside = articlesOn(shelves);
        const first = inside.slice(0, MAX_NAMED_ARTICLES).map(({ id: articleId, title, language: of, video }) => ({ id: articleId, title, language: of, hasVideo: video !== null }));
        return { id, label, articleCount: inside.length, first };
      }),
      certificateCount: heldBy(issued, earnedCertificates(giving, progress)).length,
      companyProgress: showingCompany.length > 0,
    };
  }
}

export interface AcademySectionView {
  readonly id: string;
  readonly label: string | null;
  /** Those directly in it. */
  readonly articles: readonly AcademyArticle[];
  /** The topics inside it, each after the one that contains it; `depth` is 1 for those directly in the section. */
  readonly topics: ReadonlyArray<{ readonly id: string; readonly name: string; readonly depth: number; readonly articles: readonly AcademyArticle[] }>;
}

/** ADR-0170 §8: a section whole. */
export class GetAcademySection {
  constructor(private readonly deps: Pick<AcademyDeps, 'articles' | 'customers' | 'topics' | 'progress' | 'lengths'>) {}

  async execute({ actor, sectionId, language }: { readonly actor: ActorRef; readonly sectionId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<AcademySectionView, AcademySectionNotFoundError>> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return Err(new AcademySectionNotFoundError());
    const academy = found.unwrap();
    const asked = canonicalUuid(sectionId) ?? sectionId;
    const alias = academy.aliases?.find(({ id }) => id === asked);
    const productIds = academy.aliases === undefined ? academy.productIds : alias === undefined ? [] : [alias.productId];
    const [libraries, progress] = await Promise.all([librariesOf(this.deps, productIds, language), progressOf(this.deps.progress, actor, productIds)]);
    const section = sectionsOf(libraries, academy).find(({ id }) => id === asked);
    if (section === undefined) return Err(new AcademySectionNotFoundError());
    const [own, ...inside] = section.shelves;
    const told = inAcademy(progress, await this.deps.lengths.minutesOf(productIds, articlesOn(section.shelves)));
    return Ok({ id: section.id, label: section.label, articles: (own?.articles ?? []).map(told), topics: inside.map(({ id, name, depth, articles }) => ({ id, name, depth: depth - 1, articles: articles.map(told) })) });
  }
}

export interface SearchAcademyQuery {
  readonly actor: ActorRef;
  /** What the customer looks for. It goes no further than the search: never into a store, an event, an error, a log or a trace. */
  readonly text: string;
  /** The one they read in. */
  readonly language?: ArticleLanguage | undefined;
}

/** Where an article is in a course: `number` counts from 1 what there is to read of it now. */
export interface CourseStep {
  readonly courseId: string;
  readonly title: string;
  readonly number: number;
}

/** An article that a search finds: a piece of it that says what was looked for, and the moment its video says it. */
export type FoundAcademyArticle = AcademyArticle &
  Pick<QuotedArticle, 'excerpt' | 'moment'> & {
    /** The nearest topic, or the alias of the group, it is found under; `null` when nothing leads to it. */
    readonly topic: string | null;
    /** In the course the customer goes on with, before any other; `null` in none. */
    readonly step: CourseStep | null;
  };

/** A course that a search finds, with what was looked for told apart in what it says. */
export type FoundAcademyCourse = OfferedCourse & { readonly marked: Pick<FoundCourse, 'title' | 'description'> };

export interface AcademyFindings {
  readonly courses: readonly FoundAcademyCourse[];
  readonly articles: readonly FoundAcademyArticle[];
}

export interface SearchAcademyDeps extends Pick<AcademyDeps, 'articles' | 'settings' | 'customers' | 'topics' | 'courses' | 'exams' | 'progress' | 'lengths'> {
  readonly search: Pick<ArticleSearch, 'quote'>;
  readonly clock: Clock;
}

/** ADR-0170 §8, §11, ADR-0187: the courses and the articles that say what a customer looks for, of every product they read. It answers nothing, never an error, to whoever reads none. */
export class SearchAcademy {
  constructor(private readonly deps: SearchAcademyDeps) {}

  async execute({ actor, text, language }: SearchAcademyQuery): Promise<AcademyFindings> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return { courses: [], articles: [] };
    const academy = found.unwrap();
    const { productIds } = academy;
    const [quoted, courses] = await Promise.all([this.deps.search.quote({ productIds, text, language, at: this.deps.clock.now() }), this.deps.courses.listPublished(productIds)]);
    const marked = searchCourses(courses, text, language);
    if (quoted.length + marked.length === 0) return { courses: [], articles: [] };
    const [libraries, exams, names, progress] = await Promise.all([
      librariesOf(this.deps, productIds, language),
      this.deps.exams.askedOfCourses(productIds),
      this.deps.settings.academyNames(productIds),
      progressOf(this.deps.progress, actor, productIds),
    ]);
    const articles = new Map([...libraries].map(([id, library]) => [id, library.articles]));
    const readable = [...articles.values()].flat();
    const minutesOf = await this.deps.lengths.minutesOf(productIds, readable);
    const offered = offeredCourses({ courses: courses.map((course) => courseToldIn(course, language)), articles, exams, names, minutesOf }, progress).courses;
    const topicOf = topicsByArticle(sectionsOf(libraries, academy));
    const stepOf = stepsByArticle(offered, courses, new Set(readable.map(({ id }) => id)));
    const told = inAcademy(progress, minutesOf);
    return {
      courses: marked
        .flatMap(({ courseId, title, description }) => offered.filter(({ id }) => id === courseId).map((course) => ({ ...course, marked: { title, description } })))
        .slice(0, MAX_FOUND_COURSES),
      articles: quoted.map(({ article, excerpt, moment }) => ({ ...told(article), excerpt, moment, topic: topicOf.get(article.id) ?? null, step: stepOf.get(article.id) ?? null })),
    };
  }
}

/** Under which name a customer finds each article when they go through the academy: that of the first topic it is in. */
function topicsByArticle(sections: ReturnType<typeof sectionsOf>): ReadonlyMap<string, string | null> {
  const topics = new Map<string, string | null>();
  for (const { label, shelves } of sections) {
    for (const [at, { name, articles }] of shelves.entries()) for (const { id } of articles) if (!topics.has(id)) topics.set(id, at === 0 ? label : name);
  }
  return topics;
}

/** Which step of a course each article is: of the first of these courses that has it, which come in the order they are offered. */
function stepsByArticle(offered: readonly OfferedCourse[], courses: readonly PublishedCourse[], readable: ReadonlySet<string>): ReadonlyMap<string, CourseStep> {
  const written = new Map(courses.map(({ id, articleIds }) => [id, articleIds]));
  const steps = new Map<string, CourseStep>();
  for (const { id: courseId, title } of offered) {
    for (const [at, articleId] of (written.get(courseId) ?? []).filter((id) => readable.has(id)).entries()) if (!steps.has(articleId)) steps.set(articleId, { courseId, title, number: at + 1 });
  }
  return steps;
}
