import { encodeInstantCursor, instantPageBounds } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { FROZEN_PERSON, frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { CourseNotFoundError } from '../domain/course.errors.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { CourseContent, CourseStatus } from '../domain/course.js';
import type { CourseImage } from '../domain/course-image.js';
import { languagesOfCourse } from '../domain/reading-language.js';
import { totalMinutes } from './article-lengths.js';
import type { ArticleLengths } from './article-lengths.js';
import { peopleOf } from './article-reading.js';
import type { ArticlePerson } from './article-reading.js';
import { issuedCertificateOf } from './certificate-annulment.js';
import type { IssuedCertificate } from './certificate-annulment.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { minutesIn } from './customer-courses.js';
import { loadCourse } from './course-writing.js';
import { loadArticle } from './load-article.js';
import type { ArticleAccessError } from './load-article.js';
import type { KnowledgeAgentNames } from './ports/knowledge-agent-names.js';
import type { KnowledgeReaderNames } from './ports/knowledge-reader-names.js';
import type { Completable, Completer, LearningProgressStore } from './ports/learning-progress.store.js';

export interface CourseListItem {
  readonly id: string;
  readonly status: CourseStatus;
  readonly title: string;
  /** Those the customers are told of it in, the one of its title first (ADR-0172 §5). */
  readonly languages: readonly ArticleLanguage[];
  /** In its order, those the customers do not read now included. */
  readonly articleIds: readonly string[];
  /** What those the customers read now take, in the language each was written in (ADR-0178 §1); `null` when they read none. */
  readonly minutes: number | null;
  /** Whether finishing it gives a certificate (§7). */
  readonly certificate: boolean;
  /** The one that was chosen for it (ADR-0182 §2). */
  readonly image: CourseImage | null;
  /** Its exam, only while it is on (§6). */
  readonly exam: { readonly questionCount: number } | null;
  /** How many people finished it. */
  readonly finishers: number;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

/** ADR-0170 §5, §9: the courses of a product for its editors, archived ones included, the last changed first. */
export class ListCourses {
  constructor(
    private readonly deps: {
      readonly courses: Pick<CourseRepository, 'listByProduct'>;
      readonly articles: Pick<ArticleRepository, 'listPublished'>;
      readonly lengths: Pick<ArticleLengths, 'minutesOf'>;
      readonly progress: Pick<LearningProgressStore, 'finishersByCourse'>;
      readonly exams: Pick<ExamRepository, 'askedOfCourses'>;
      readonly names: KnowledgeAgentNames;
      readonly policy: KnowledgeAccessPolicy;
    },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<readonly CourseListItem[], ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'EDITOR')) return Err(new ArticleNotAllowedError());
    const [rows, published, finishers, asked] = await Promise.all([
      this.deps.courses.listByProduct(productId),
      this.deps.articles.listPublished(productId),
      this.deps.progress.finishersByCourse(productId),
      this.deps.exams.askedOfCourses([productId]),
    ]);
    const [personOf, minutesOf] = await Promise.all([peopleOf(this.deps.names, rows.map(({ updatedBy }) => updatedBy)), minutesIn(this.deps.lengths, [productId], rows.map(({ content }) => content), published)]);
    const readable = new Set(published.map((article) => article.id));
    return Ok(
      rows.map(({ id, status, content, updatedAt, updatedBy }) => {
        const { title, articleIds, certificate, image } = content;
        const [exam, read] = [asked.get(id), articleIds.filter((articleId) => readable.has(articleId))];
        const minutes = read.length === 0 ? null : totalMinutes(read, (articleId) => minutesOf({ id: articleId }));
        return { id, status, title, languages: languagesOfCourse(content), articleIds, minutes, certificate, image, exam: exam === undefined ? null : { questionCount: exam.questionCount }, finishers: finishers.get(id) ?? 0, updatedAt, updatedBy: personOf(updatedBy) };
      }),
    );
  }
}

export interface CourseView extends CourseContent {
  readonly id: string;
  readonly productId: string;
  readonly version: number;
  readonly status: CourseStatus;
  readonly updatedAt: Date;
  readonly updatedBy: ArticlePerson | null;
}

export class GetCourse {
  constructor(private readonly deps: { readonly courses: Pick<CourseRepository, 'findById'>; readonly names: KnowledgeAgentNames; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, courseId }: { readonly actor: ActorRef; readonly courseId: string }): Promise<Result<CourseView, CourseNotFoundError>> {
    const loaded = await loadCourse(this.deps, actor, courseId);
    if (loaded.isErr()) return loaded;
    const { id, productId, version, status, content, updatedAt, updatedBy } = loaded.unwrap().toSnapshot();
    const personOf = await peopleOf(this.deps.names, [updatedBy]);
    return Ok({ id, productId, version, status, ...content, updatedAt, updatedBy: personOf(updatedBy) });
  }
}

/** A person who completed an article or finished a course, as an editor is told. With their data frozen it does not say who they are (ADR-0191 §5). */
export interface CompleterView extends Completer, FrozenMark {
  readonly name: string;
  readonly company: string | null;
  /** The one they were issued of it (§7); `null` while they never opened one. */
  readonly certificate: IssuedCertificate | null;
}

export interface CompleterPage {
  /** All of them, whatever the page. */
  readonly total: number;
  /** The last one first. A page may be shorter than what was asked, also when there is a next one: whoever the contacts do not name any more is counted and not told. */
  readonly people: readonly CompleterView[];
  readonly nextCursor: string | null;
}

export interface CompletersDeps {
  readonly progress: Pick<LearningProgressStore, 'completersOf'>;
  readonly people: KnowledgeReaderNames;
  readonly certificates: Pick<CertificateRepository, 'ofPeople'>;
}

export async function completerPage({ progress, people, certificates }: CompletersDeps, actor: ActorRef, what: Completable, page: PageQuery): Promise<Result<CompleterPage, InvalidListQueryError>> {
  const bounds = instantPageBounds(page);
  if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
  const { limit, after } = bounds;
  const { total, completers } = await progress.completersOf(what, { limit: limit + 1, after: after === undefined ? undefined : { completedAt: after.at, contactId: after.id } });
  const shown = completers.slice(0, limit);
  const [contactIds, last] = [shown.map(({ contactId }) => contactId), shown.at(-1)];
  const [names, issued] = shown.length === 0 ? [new Map<string, never>(), new Map<string, never>()] : await Promise.all([people.namesOf(contactIds), certificates.ofPeople(what.id, contactIds)]);
  return Ok({
    total,
    people: shown.flatMap((completer) => {
      const [known, certificate] = [names.get(completer.contactId), issued.get(completer.contactId)];
      if (known === undefined) return [];
      const mark = frozenMarkOf(actor, known);
      if (isWithheldFrom(actor, known)) return [{ ...completer, name: FROZEN_PERSON.displayName, company: null, certificate: null, ...mark }]; // the certificate names them
      return [{ ...completer, name: known.name, company: known.company, certificate: certificate === undefined ? null : issuedCertificateOf(certificate), ...mark }];
    }),
    nextCursor: completers.length > limit && last !== undefined ? encodeInstantCursor({ at: last.completedAt, id: last.contactId }) : null,
  });
}

/** ADR-0170 §9: who completed an article, for the editors of its product. */
export class ListArticleCompleters {
  constructor(private readonly deps: CompletersDeps & { readonly articles: ArticleRepository; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, articleId, ...page }: PageQuery & { readonly actor: ActorRef; readonly articleId: string }): Promise<Result<CompleterPage, ArticleAccessError | InvalidListQueryError>> {
    const loaded = await loadArticle(this.deps, actor, articleId, 'EDITOR');
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    return completerPage(this.deps, actor, { kind: 'ARTICLE', id, productId }, page);
  }
}

/** ADR-0170 §9: who finished a course, for the editors of its product. */
export class ListCourseCompleters {
  constructor(private readonly deps: CompletersDeps & { readonly courses: Pick<CourseRepository, 'findById'>; readonly policy: KnowledgeAccessPolicy }) {}

  async execute({ actor, courseId, ...page }: PageQuery & { readonly actor: ActorRef; readonly courseId: string }): Promise<Result<CompleterPage, CourseNotFoundError | InvalidListQueryError>> {
    const loaded = await loadCourse(this.deps, actor, courseId);
    if (loaded.isErr()) return loaded;
    const { id, productId } = loaded.unwrap();
    return completerPage(this.deps, actor, { kind: 'COURSE', id, productId }, page);
  }
}
