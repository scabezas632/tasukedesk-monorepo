import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import { CompanyPersonNotFoundError, CompanyProgressNotAllowedError } from '../domain/company-progress.errors.js';
import { accomplishmentsOf, lastDayOf } from '../domain/company-progress.js';
import type { Accomplishments } from '../domain/company-progress.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { personNameOf } from '../domain/person-name.js';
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
  readonly paths: Pick<LearningPathRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfPaths'>;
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

/** What the people who belong to the company of the customer now did in those products, or only one of them. */
async function companyOf(deps: CompanyProgressDeps, actor: ActorRef, personId?: string): Promise<Result<readonly Colleague[], CompanyProgressNotAllowedError>> {
  const academy = await deps.customers.academyOf(actor);
  const productIds = academy.isNone() ? [] : await showingCompanyTo(deps.settings, actor, academy.unwrap().productIds);
  if (actor.type !== 'CONTACT' || productIds.length === 0) return Err(new CompanyProgressNotAllowedError());
  const names = await deps.people.colleaguesOf(actor.contactId);
  const asked = [...names.keys()].filter((id) => personId === undefined || id === personId);
  const [progress, articles, paths, exams] = await Promise.all([
    deps.progress.ofPeople(asked, productIds),
    Promise.all(productIds.map(async (productId) => [productId, await deps.articles.listPublished(productId)] as const)),
    deps.paths.listPublished(productIds),
    deps.exams.askedOfPaths(productIds),
  ]);
  const offered = { articles: new Map(articles), paths, exams };
  return Ok(
    [...progress].flatMap(([id, everything]): readonly Colleague[] => {
      const did = accomplishmentsOf(offered, everything);
      const lastAt = lastDayOf(did);
      return lastAt === null ? [] : [{ id, name: personNameOf(names.get(id) ?? '') ?? null, lastAt, ...did }];
    }),
  );
}

export interface CompanyPersonSummary extends Pick<Colleague, 'id' | 'name' | 'lastAt'> {
  /** How many paths and how many articles they completed, and how many exams they passed. */
  readonly pathCount: number;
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

const summaryOf = ({ id, name, lastAt, paths, articles }: Colleague): CompanyPersonSummary => ({
  id,
  name,
  pathCount: paths.filter(({ completedAt }) => completedAt !== null).length,
  articleCount: articles.filter(({ completedAt }) => completedAt !== null).length,
  examCount: [...paths, ...articles].filter(({ passedAt }) => passedAt !== null).length,
  lastAt,
});

/**
 * ADR-0170 §10: who of the company of the customer completed or passed something; who did nothing is not named. A company fits in memory, where it is put in order, so the cursor only says who the
 * page ended with, and never their name. When they are no longer there the next page is the first one again: nobody is missed.
 */
export class ListCompanyPeople {
  constructor(private readonly deps: CompanyProgressDeps) {}

  async execute({ actor, ...page }: PageQuery & { readonly actor: ActorRef }): Promise<Result<CompanyPeoplePage, CompanyProgressNotAllowedError | InvalidListQueryError>> {
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const company = await companyOf(this.deps, actor);
    if (company.isErr()) return Err(company.unwrapErr());
    const everybody = [...company.unwrap()].sort(byName);
    const { items, nextCursor } = pageOf(everybody.slice(everybody.findIndex(({ id }) => id === bounds.after) + 1), bounds.limit);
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

  async execute({ actor, personId }: { readonly actor: ActorRef; readonly personId: string }): Promise<Result<CompanyPersonView, CompanyProgressNotAllowedError | CompanyPersonNotFoundError>> {
    const company = await companyOf(this.deps, actor, canonicalUuid(personId) ?? personId);
    if (company.isErr()) return Err(company.unwrapErr());
    const [person] = company.unwrap();
    if (person === undefined) return Err(new CompanyPersonNotFoundError());
    const { id, name, paths, articles } = person;
    return Ok({ id, name, paths, articles });
  }
}
