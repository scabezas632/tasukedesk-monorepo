import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleImageNotFoundError } from '../domain/article-image.errors.js';
import { ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { Article, ArticleLanguage } from '../domain/article.js';
import type { CertifyingAcademy } from '../domain/earned-certificates.js';
import { ExamRequiredError } from '../domain/exam.errors.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { CourseNotFoundError } from '../domain/course.errors.js';
import type { CourseRepository, PublishedCourse } from '../domain/course.repository.js';
import type { Course, CourseContent } from '../domain/course.js';
import { uploadedImageOf } from '../domain/course-image.js';
import type { CourseImage } from '../domain/course-image.js';
import { completionOf, NO_PROGRESS, takesThePlace, walkOf } from '../domain/learning-progress.js';
import type { CompletionState, LearningProgress, CourseWalk } from '../domain/learning-progress.js';
import { courseToldIn, readIn } from '../domain/reading-language.js';
import type { ToldSection } from '../domain/reading-language.js';
import { byTitle } from '../domain/topic-shelves.js';
import type { ReadArticleImage } from './article-images.js';
import { totalMinutes } from './article-lengths.js';
import type { ArticleLengths, MinutesOfArticle } from './article-lengths.js';
import { offerOf, readableBy } from './customer-articles.js';
import type { OfferedArticle } from './customer-articles.js';
import { certificateLookOf, givesCertificate } from './given-certificate.js';
import type { CertificateLook } from './given-certificate.js';
import { pathEndingsOf } from './learning-path-settling.js';
import type { PathEndingDeps } from './learning-path-settling.js';
import { askedExamOf, offerOfExam } from './offered-exam.js';
import type { OfferedExam } from './offered-exam.js';
import type { ArticleImageContent } from './ports/article-images.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';
import type { CompletedArticle, LearningProgressStore, CourseToFinish } from './ports/learning-progress.store.js';

/** What the customer did in these products. */
export const progressOf = (progress: Pick<LearningProgressStore, 'of'>, actor: ActorRef, productIds: readonly string[]): Promise<LearningProgress> =>
  actor.type === 'CONTACT' ? progress.of(actor.contactId, productIds) : Promise.resolve(NO_PROGRESS);

/** An article as the academy offers it: with how long it takes (ADR-0178 §1), whether a video tells it (ADR-0186) and whether the customer completed it. */
export interface AcademyArticle extends OfferedArticle {
  readonly minutes: number;
  readonly hasVideo: boolean;
  readonly completion: CompletionState | null;
}
export const inAcademy = (progress: LearningProgress, minutesOf: MinutesOfArticle) => (article: SuggestableArticle): AcademyArticle => ({ ...offerOf(article), minutes: minutesOf(article), hasVideo: article.video !== null, completion: completionOf(article, progress) });

/** ADR-0177 §2: a section as the customer goes through it. How much of it they did is worked out, never kept. */
export interface AcademyCourseSection {
  readonly title: string;
  readonly language: ArticleLanguage;
  /** Those of the course that are in it; never empty. */
  readonly articleIds: readonly string[];
  readonly minutes: number;
  readonly completedCount: number;
}

/** One with nothing of what the customer sees of the course is not there. */
function sectionsWalked(sections: readonly ToldSection[], { articles }: CourseWalk, progress: LearningProgress, minutesOf: MinutesOfArticle): readonly AcademyCourseSection[] {
  const seen = new Set(articles.map(({ id }) => id));
  return sections.flatMap(({ title, language, articleIds }) => {
    const there = articleIds.filter((id) => seen.has(id));
    return there.length === 0 ? [] : [{ title, language, articleIds: there, minutes: totalMinutes(there, (id) => minutesOf({ id })), completedCount: there.filter((id) => progress.articles.has(id)).length }];
  });
}

/** A course before opening it. */
export interface OfferedCourse extends Omit<CourseWalk, 'articles'> {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Who it is for, in the same language as the title (ADR-0178 §2); `null` when it does not say it. */
  readonly audience: string | null;
  /** The one that was chosen for it, in any language; `null` for the automatic drawing (ADR-0182 §2). */
  readonly image: CourseImage | null;
  /** The one those two are in: the original when the course does not say them in that of the customer (ADR-0172 §5). */
  readonly language: ArticleLanguage;
  readonly articleCount: number;
  /** What those articles take, without the exam (ADR-0178 §1). */
  readonly minutes: number;
  /** The one it ends with; `null` when it has none. */
  readonly exam: OfferedExam | null;
  /** Whether finishing it gives a certificate (§7). */
  readonly givesCertificate: boolean;
}

/** What the customer is in the middle of goes first, and what they finished last. */
export const stageOf = ({ completedCount, finishedAt, exam }: Pick<OfferedCourse, 'completedCount' | 'finishedAt' | 'exam'>): number => (finishedAt !== null ? 2 : completedCount > 0 || (exam !== null && exam.passedAt !== null) ? 0 : 1);

type ToldCourse = Omit<PublishedCourse, 'sections'> & { readonly sections: readonly ToldSection[] };

/** How long the articles of these courses take. The texts of the others are not read. */
export const minutesIn = (lengths: Pick<ArticleLengths, 'minutesOf'>, productIds: readonly string[], courses: readonly { readonly articleIds: readonly string[] }[], articles: Iterable<SuggestableArticle>): Promise<MinutesOfArticle> => {
  const inThem = new Set(courses.flatMap(({ articleIds }) => articleIds));
  return lengths.minutesOf(productIds, [...articles].filter(({ id }) => inThem.has(id)));
};

/** ADR-0170 §5: the courses with something to read, by how far the customer is and then by title. `current`: the one they go on with, whole; `null` when they finished them all. */
export function offeredCourses({ courses, articles, exams, names, minutesOf }: Pick<CertifyingAcademy, 'articles' | 'exams' | 'names'> & { readonly courses: readonly ToldCourse[]; readonly minutesOf: MinutesOfArticle }, progress: LearningProgress): { readonly courses: readonly OfferedCourse[]; readonly current: CurrentCourse | null } {
  const readable = new Map([...articles.values()].flat().map((article) => [article.id, article]));
  const walked = courses
    .flatMap((course) => {
      const exam = exams.get(course.id);
      const walk = walkOf({ ...course, asksForExam: exam !== undefined }, readable, progress);
      if (walk === null) return [];
      const { id, title, description, audience, image, language, certificate, productId } = course;
      const offered = { id, title, description, audience: audience || null, image, language, minutes: totalMinutes(walk.articles, minutesOf), completedCount: walk.completedCount, finishedAt: walk.finishedAt, exam: offerOfExam(exam, progress), givesCertificate: certificate && names.has(productId) };
      return [{ offered, productId, read: walk.articles, sections: sectionsWalked(course.sections, walk, progress, minutesOf) }];
    })
    .sort((a, b) => stageOf(a.offered) - stageOf(b.offered) || byTitle(a.offered, b.offered));
  const next = walked.find(({ offered }) => offered.finishedAt === null);
  return {
    courses: walked.map(({ offered, read }) => ({ ...offered, articleCount: read.length })),
    current: next === undefined ? null : { ...next.offered, productId: next.productId, articles: next.read.map(inAcademy(progress, minutesOf)), sections: next.sections },
  };
}

export interface CustomerCoursesDeps {
  readonly articles: Pick<ArticleRepository, 'findById' | 'listPublished'>;
  readonly courses: Pick<CourseRepository, 'findById' | 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'findById' | 'askedOfCourses'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'complete' | 'finish' | 'finishPath'>;
  readonly learningPaths: PathEndingDeps['learningPaths'];
  readonly customers: Pick<KnowledgeCustomerSource, 'reads'>;
}

interface WalkedCourse extends Omit<OfferedCourse, 'articleCount'> {
  /** In the order of the course, which guides and does not block. */
  readonly articles: readonly AcademyArticle[];
  readonly sections: readonly AcademyCourseSection[];
}

/** The course to go on with, and the product it is of, which says how its certificate looks. */
export interface CurrentCourse extends WalkedCourse {
  readonly productId: string;
}

export interface CustomerCourseView extends WalkedCourse {
  /** How the certificate it gives looks (ADR-0170 §7); `null` when it gives none. */
  readonly certificateLook: CertificateLook | null;
}

/** The course, while it is published in a product the customer reads and has something to read; with all they read in that product, in their language (ADR-0172 §2). */
export async function readableCourse(
  { articles, courses, customers }: Pick<CustomerCoursesDeps, 'articles' | 'courses' | 'customers'>,
  actor: ActorRef,
  courseId: string,
  language?: ArticleLanguage,
): Promise<Option<{ readonly course: Course; readonly content: ReturnType<typeof courseToldIn<CourseContent>>; readonly readable: ReadonlyMap<string, SuggestableArticle> }>> {
  const found = await courses.findById(courseId);
  if (found.isNone()) return None;
  const course = found.unwrap();
  if (!course.isPublished || !(await customers.reads(actor, course.productId))) return None;
  const readable = new Map((await articles.listPublished(course.productId)).map((article) => [article.id, readIn(article, language)]));
  return course.articleIds.some((id) => readable.has(id)) ? Some({ course, content: courseToldIn(course.toSnapshot().content, language), readable }) : None;
}

/** ADR-0170 §5: a course the customer opens. One they do not read, or with nothing to read, is the same not found. */
export class GetCustomerCourse {
  constructor(
    private readonly deps: Omit<CustomerCoursesDeps, 'progress' | 'learningPaths'> & {
      readonly progress: Pick<LearningProgressStore, 'of'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'of'>;
      readonly appearances: KnowledgeAppearanceDirectory;
      readonly lengths: Pick<ArticleLengths, 'minutesOf'>;
    },
  ) {}

  async execute({ actor, courseId, language }: { readonly actor: ActorRef; readonly courseId: string; readonly language?: ArticleLanguage | undefined }): Promise<Result<CustomerCourseView, CourseNotFoundError>> {
    const found = await readableCourse(this.deps, actor, courseId, language);
    if (found.isNone()) return Err(new CourseNotFoundError());
    const { course: { id, productId }, content, readable } = found.unwrap();
    const { title, description, audience, image, articleIds, certificate, sections } = content;
    const [exam, progress, gives, minutesOf] = await Promise.all([
      askedExamOf(this.deps.exams, id),
      progressOf(this.deps.progress, actor, [productId]),
      givesCertificate(this.deps.settings, productId, certificate),
      minutesIn(this.deps.lengths, [productId], [content], readable.values()),
    ]);
    const walk = walkOf({ id, articleIds, asksForExam: exam !== undefined }, readable, progress);
    if (walk === null) return Err(new CourseNotFoundError());
    const certificateLook = await certificateLookOf(this.deps, productId, gives);
    return Ok({
      id, title, description, certificateLook,
      audience: audience || null,
      image,
      language: content.language,
      minutes: totalMinutes(walk.articles, minutesOf),
      completedCount: walk.completedCount,
      finishedAt: walk.finishedAt,
      exam: offerOfExam(exam, progress),
      givesCertificate: gives,
      articles: walk.articles.map(inAcademy(progress, minutesOf)),
      sections: sectionsWalked(sections, walk, progress, minutesOf),
    });
  }
}

/** ADR-0182 §2: the image that was uploaded for a course the customer reads, while it is the one the course has. */
export class ReadCustomerCourseImage {
  constructor(private readonly deps: Pick<CustomerCoursesDeps, 'articles' | 'courses' | 'customers'> & { readonly images: Pick<ReadArticleImage, 'open'> }) {}

  async execute({ actor, courseId, imageId }: { readonly actor: ActorRef; readonly courseId: string; readonly imageId: string }): Promise<Result<ArticleImageContent, ArticleImageNotFoundError>> {
    const found = await readableCourse(this.deps, actor, courseId);
    if (found.isNone()) return Err(new ArticleImageNotFoundError());
    const { productId, image } = found.unwrap().course;
    const shown = uploadedImageOf(image);
    return shown !== undefined && shown === canonicalUuid(imageId) ? this.deps.images.open(actor.tenantId, productId, shown) : Err(new ArticleImageNotFoundError());
  }
}

/** What it takes to finish each of these courses as they are now: every article that the customers read of it, and its exam if it asks for one. */
export async function endingsOf(
  { articles, exams }: { readonly articles: Pick<ArticleRepository, 'listPublished'>; readonly exams: Pick<ExamRepository, 'askedOfCourses'> },
  courses: readonly PublishedCourse[],
  productId: string,
): Promise<ReadonlyArray<Pick<CourseToFinish, 'productId' | 'courseId' | 'articleIds' | 'examId'>>> {
  if (courses.length === 0) return [];
  const [published, asked] = await Promise.all([articles.listPublished(productId), exams.askedOfCourses([productId])]);
  const readable = new Set(published.map(({ id }) => id));
  return courses.map((course) => ({ productId, courseId: course.id, articleIds: course.articleIds.filter((id) => readable.has(id)), examId: asked.get(course.id)?.id }));
}

export interface CompleteArticleCommand {
  readonly actor: ActorRef;
  readonly articleId: string;
  /** Which publication of it they had open. */
  readonly number: number;
  /** The language they read in: what they had open was in it, or in the original one while it is not published so. */
  readonly language?: ArticleLanguage | undefined;
}

/**
 * ADR-0172 §5: what they read of an article, which completes it in every language: the publication they had open, never one after what is published now, in the language it really was.
 * `insteadOf`: the completion it takes the place of, though its number is a later one.
 */
export function readingOf(article: Article, { number, language }: Pick<CompleteArticleCommand, 'number' | 'language'>, { articles }: LearningProgress): Pick<CompletedArticle, 'number' | 'language' | 'insteadOf'> | undefined {
  const published = article.publishedIn(language);
  if (published === null) return undefined;
  const [read, had] = [{ number: Math.min(number, published.number), language: published.content.language }, articles.get(article.id)];
  return { ...read, insteadOf: had !== undefined && takesThePlace(article.completable, read, had) ? had.number : undefined };
}

/**
 * ADR-0170 §5: the customer completed an article, once for every course that has it, and finishes the ones where nothing is left. What they could not read is the same not found as reading it.
 * The product knows them before anything is kept of them (§10). Said again it is the same, and it settles what a first time that stopped halfway left undone. An article that asks for an exam is
 * completed by passing it (§6); whoever had completed it before says so as always.
 */
export class CompleteArticle {
  constructor(private readonly deps: CustomerCoursesDeps & { readonly readers: KnowledgeReaderDirectory; readonly clock: Clock; readonly ids: IdGenerator }) {}

  async execute({ actor, articleId, ...open }: CompleteArticleCommand): Promise<Result<CompletionState, ArticleNotFoundError | ExamRequiredError>> {
    const found = await readableBy(this.deps, actor, articleId);
    if (actor.type !== 'CONTACT' || found.isNone()) return Err(new ArticleNotFoundError());
    const [article, { contactId }, at] = [found.unwrap(), actor, this.deps.clock.now()];
    const { id, productId } = article;
    const [exam, did] = await Promise.all([askedExamOf(this.deps.exams, id), this.deps.progress.of(contactId, [productId])]);
    const read = readingOf(article, open, did);
    if (read === undefined) return Err(new ArticleNotFoundError());
    if (exam !== undefined && !did.articles.has(id)) return Err(new ExamRequiredError());
    await this.deps.readers.markKnownIn(contactId, productId);
    await this.deps.progress.complete({ id: this.deps.ids.next(), contactId, productId, articleId: id, ...read, at });
    const courses = (await this.deps.courses.listPublished([productId])).filter(({ articleIds }) => articleIds.includes(id));
    for (const ending of await endingsOf(this.deps, courses, productId)) await this.deps.progress.finish({ ...ending, contactId, at });
    for (const ending of await pathEndingsOf(this.deps, productId, new Set(courses.map((course) => course.id)))) await this.deps.progress.finishPath({ ...ending, contactId });
    return Ok(completionOf(article.completable, await this.deps.progress.of(contactId, [productId])) ?? { completedAt: at, updated: false });
  }
}

export interface ChangedCourse {
  readonly productId: string;
  /** The course that changed, or the article that is no longer read. */
  readonly courseId?: string | undefined;
  readonly articleId?: string | undefined;
  /** A path whose courses changed, or that was published (ADR-0177 §3). */
  readonly learningPathId?: string | undefined;
  /** When it happened: the day whoever had completed all that is left finished it. */
  readonly at: Date;
}

/**
 * ADR-0170 §5: a course lost an article, because an editor took it out or it was archived, or its exam was turned off. Whoever had done all the rest finished it, and what is added later is not
 * asked of them. The paths of those courses are settled after them, and so are those of a course that was archived, and a path that changed (ADR-0177 §3).
 * It reads courses and paths as they are now, so said late or again it leaves the same.
 */
export class SettleCourses {
  constructor(private readonly deps: Pick<CustomerCoursesDeps, 'articles' | 'courses' | 'exams' | 'progress' | 'learningPaths'>) {}

  async execute({ productId, courseId, articleId, learningPathId, at }: ChangedCourse): Promise<void> {
    const courses = (await this.deps.courses.listPublished([productId])).filter(({ id, articleIds }) => id === courseId || (articleId !== undefined && articleIds.includes(articleId)));
    for (const ending of await endingsOf(this.deps, courses, productId)) await this.deps.progress.finish({ ...ending, at });
    const touched = new Set([...courses.map(({ id }) => id), ...(courseId === undefined ? [] : [courseId])]);
    for (const ending of await pathEndingsOf(this.deps, productId, touched, learningPathId)) await this.deps.progress.finishPath(ending);
  }
}
