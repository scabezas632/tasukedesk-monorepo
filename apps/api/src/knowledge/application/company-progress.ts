import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageBounds, PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import { CompanyPersonNotFoundError, CompanyProgressNotAllowedError, CompanySubjectNotFoundError } from '../domain/company-progress.errors.js';
import { accomplishmentsOf, lastDayOf, subjectsOf } from '../domain/company-progress.js';
import type { Accomplishment, Accomplishments, CompletedSubject } from '../domain/company-progress.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { personNameOf } from '../domain/person-name.js';
import { readIn, readCourseIn } from '../domain/reading-language.js';
import type { CompanyPeopleDirectory } from './ports/company-people.directory.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

/**
 * ADR-0170 §10, «Las empresas ven el avance de su gente»: of the products a customer reads, those where they see what their company did. It takes both: their product says in the token that they
 * follow the training of their company, and its administrator turned it on.
 */
export const showingCompanyTo = async (settings: Pick<KnowledgeSettingsRepository, 'showingCompanyProgress'>, actor: ActorRef, productIds: readonly string[]): Promise<readonly string[]> =>
  actor.type === 'CONTACT' && actor.companyScope ? settings.showingCompanyProgress(productIds) : [];

export interface CompanyProgressDeps {
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly learningPaths: Pick<LearningPathRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfCourses'>;
  readonly progress: Pick<LearningProgressStore, 'ofPeople'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'showingCompanyProgress'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>;
  readonly people: CompanyPeopleDirectory;
}

/** Somebody of the company who completed or passed something. */
interface Colleague extends Accomplishments {
  readonly id: string;
  /** `null` when their product sends none that others may read. */
  readonly name: string | null;
  readonly lastAt: Date;
}

export interface CompanyProgressQuery {
  readonly actor: ActorRef;
  /** The one whoever asks reads in: what the others did is told of in it (ADR-0172 §2). */
  readonly language?: ArticleLanguage | undefined;
}

/** What the people who belong to the company of the customer now did in those products, or only one of them. */
async function companyOf(deps: CompanyProgressDeps, { actor, language }: CompanyProgressQuery, personId?: string): Promise<Result<readonly Colleague[], CompanyProgressNotAllowedError>> {
  const academy = await deps.customers.academyOf(actor);
  const productIds = academy.isNone() ? [] : await showingCompanyTo(deps.settings, actor, academy.unwrap().productIds);
  if (actor.type !== 'CONTACT' || productIds.length === 0) return Err(new CompanyProgressNotAllowedError());
  const names = await deps.people.colleaguesOf(actor.contactId);
  const asked = [...names.keys()].filter((id) => personId === undefined || id === personId);
  const [progress, articles, courses, exams, paths] = await Promise.all([
    deps.progress.ofPeople(asked, productIds),
    Promise.all(productIds.map(async (productId) => [productId, (await deps.articles.listPublished(productId)).map((article) => readIn(article, language))] as const)),
    deps.courses.listPublished(productIds),
    deps.exams.askedOfCourses(productIds),
    deps.learningPaths.listPublished(productIds),
  ]);
  const offered = { articles: new Map(articles), courses: courses.map((course) => readCourseIn(course, language)), exams, learningPaths: paths.map((path) => readCourseIn(path, language)) };
  return Ok(
    [...progress].flatMap(([id, everything]): readonly Colleague[] => {
      const did = accomplishmentsOf(offered, everything);
      const lastAt = lastDayOf(did);
      return lastAt === null ? [] : [{ id, name: personNameOf(names.get(id) ?? '') ?? null, lastAt, ...did }];
    }),
  );
}

export interface CompanyPersonSummary extends Pick<Colleague, 'id' | 'name' | 'lastAt'> {
  /** How many paths, courses and articles they completed, and how many exams they passed. */
  readonly learningPathCount: number;
  readonly courseCount: number;
  readonly articleCount: number;
  readonly examCount: number;
}

export interface CompanyPeoplePage {
  /** All of them, whatever the page. */
  readonly total: number;
  /** By name, and at the end whoever has none to show. */
  readonly people: readonly CompanyPersonSummary[];
  readonly nextCursor: string | null;
}

const words = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const byName = (a: Colleague, b: Colleague): number => Number(a.name === null) - Number(b.name === null) || words.compare(a.name ?? '', b.name ?? '') || (a.id < b.id ? -1 : 1);

/**
 * A company fits in memory, where it is put in order, so the cursor only says who the page ended with, and never their name. When they are no longer there the next page is the first one again:
 * nobody is missed.
 */
const pageAfter = <T extends { readonly id: string }>(everybody: readonly T[], { after, limit }: Extract<PageBounds, { readonly ok: true }>) => pageOf(everybody.slice(everybody.findIndex(({ id }) => id === after) + 1), limit);

const summaryOf = ({ id, name, lastAt, learningPaths, courses, articles }: Colleague): CompanyPersonSummary => ({
  id,
  name,
  learningPathCount: learningPaths.length,
  courseCount: courses.filter(({ completedAt }) => completedAt !== null).length,
  articleCount: articles.filter(({ completedAt }) => completedAt !== null).length,
  examCount: [...courses, ...articles].filter(({ passedAt }) => passedAt !== null).length,
  lastAt,
});

/** ADR-0170 §10: who of the company of the customer completed or passed something; who did nothing is not named. */
export class ListCompanyPeople {
  constructor(private readonly deps: CompanyProgressDeps) {}

  async execute({ actor, ...page }: PageQuery & { readonly actor: ActorRef }): Promise<Result<CompanyPeoplePage, CompanyProgressNotAllowedError | InvalidListQueryError>> {
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const company = await companyOf(this.deps, { actor });
    if (company.isErr()) return Err(company.unwrapErr());
    const everybody = [...company.unwrap()].sort(byName);
    const { items, nextCursor } = pageAfter(everybody, bounds);
    return Ok({ total: everybody.length, people: items.map(summaryOf), nextCursor });
  }
}

export interface CompanyPersonView extends Accomplishments {
  readonly id: string;
  readonly name: string | null;
}

/** ADR-0170 §10: what one of them completed and passed, and when. Whoever is not in the list is the same not found. */
export class GetCompanyPerson {
  constructor(private readonly deps: CompanyProgressDeps) {}

  async execute({ personId, ...query }: CompanyProgressQuery & { readonly personId: string }): Promise<Result<CompanyPersonView, CompanyProgressNotAllowedError | CompanyPersonNotFoundError>> {
    const company = await companyOf(this.deps, query, canonicalUuid(personId) ?? personId);
    if (company.isErr()) return Err(company.unwrapErr());
    const [person] = company.unwrap();
    if (person === undefined) return Err(new CompanyPersonNotFoundError());
    const { id, name, learningPaths, courses, articles } = person;
    return Ok({ id, name, learningPaths, courses, articles });
  }
}

/** ADR-0170 §10: the articles, the courses and the paths that somebody of the company completed or passed, with how many of them did. What nobody did is not said. */
export class ListCompanySubjects {
  constructor(private readonly deps: CompanyProgressDeps) {}

  async execute(query: CompanyProgressQuery): Promise<Result<readonly CompletedSubject[], CompanyProgressNotAllowedError>> {
    return (await companyOf(this.deps, query)).map(subjectsOf);
  }
}

/** Somebody who completed it or passed its exam, and when. */
export interface SubjectPerson extends Pick<Colleague, 'id' | 'name'>, Pick<Accomplishment, 'completedAt' | 'passedAt'> {}

export interface CompanySubjectView extends CompletedSubject {
  /** In the order of `CompanyPeoplePage`. */
  readonly people: readonly SubjectPerson[];
  readonly nextCursor: string | null;
}

/** ADR-0170 §10: who of the company completed one of them or passed its exam, and when. Whatever none of them did is the same not found. */
export class GetCompanySubject {
  constructor(private readonly deps: CompanyProgressDeps) {}

  async execute({ actor, language, subjectId, ...page }: PageQuery & CompanyProgressQuery & { readonly subjectId: string }): Promise<Result<CompanySubjectView, CompanyProgressNotAllowedError | CompanySubjectNotFoundError | InvalidListQueryError>> {
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const company = await companyOf(this.deps, { actor, language });
    if (company.isErr()) return Err(company.unwrapErr());
    const id = canonicalUuid(subjectId) ?? subjectId;
    const subject = subjectsOf(company.unwrap()).find((one) => one.id === id);
    if (subject === undefined) return Err(new CompanySubjectNotFoundError());
    const people = [...company.unwrap()].sort(byName).flatMap(({ id: personId, name, learningPaths, courses, articles }): readonly SubjectPerson[] =>
      [...learningPaths, ...courses, ...articles].filter((one) => one.id === id).map(({ completedAt, passedAt }) => ({ id: personId, name, completedAt, passedAt })),
    );
    const { items, nextCursor } = pageAfter(people, bounds);
    return Ok({ ...subject, people: items, nextCursor });
  }
}
