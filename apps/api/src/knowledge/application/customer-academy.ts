import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AcademySectionNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import { earnedCertificates } from '../domain/earned-certificates.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { articlesOn, shelvesOf } from '../domain/topic-shelves.js';
import type { TopicShelf, TopicShelves } from '../domain/topic-shelves.js';
import { showingCompanyTo } from './company-progress.js';
import { heldBy } from './customer-certificates.js';
import { inAcademy, offeredPaths, progressOf } from './customer-paths.js';
import type { AcademyArticle, CustomerPathView, OfferedPath } from './customer-paths.js';
import type { ArticleSearch, QuotedArticle } from './ports/article-search.js';
import type { CustomerAcademy, KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

/** The section of what no topic leads to. A group has none: what no alias leads to is found by searching. */
export const LOOSE_SECTION = 'other';

export interface AcademyDeps {
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'showingCompanyProgress'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>;
  readonly topics: KnowledgeTopicDirectory;
  readonly paths: Pick<LearningPathRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfPaths' | 'certifyingArticles'>;
  readonly progress: Pick<LearningProgressStore, 'of'>;
  readonly certificates: Pick<CertificateRepository, 'listOf'>;
}

/** What the customers read now of a product, and how they go through it. */
interface Library {
  readonly articles: readonly SuggestableArticle[];
  readonly shelves: TopicShelves;
}

async function librariesOf({ articles, topics }: Pick<AcademyDeps, 'articles' | 'topics'>, productIds: readonly string[]): Promise<ReadonlyMap<string, Library>> {
  return new Map(
    await Promise.all(
      productIds.map(async (productId) => {
        const [published, tree] = await Promise.all([articles.listPublished(productId), topics.topicsOf(productId)]);
        return [productId, { articles: published, shelves: shelvesOf(tree, published) }] as const;
      }),
    ),
  );
}

/** What a customer goes through the academy by: a topic nothing contains, an alias of their group, or what no topic leads to, which has no name. */
interface Section {
  readonly id: string;
  readonly label: string | null;
  /** The section itself and, after it, the topics inside. */
  readonly shelves: readonly TopicShelf[];
}

function sectionsOf(libraries: ReadonlyMap<string, Library>, { aliases }: CustomerAcademy): readonly Section[] {
  const sections =
    aliases === undefined
      ? [...libraries.values()].flatMap(({ shelves: { roots, under, loose } }): readonly Section[] => [
          ...roots.map(({ id, name }) => ({ id, label: name, shelves: under(id) })),
          { id: LOOSE_SECTION, label: null, shelves: loose.length === 0 ? [] : [{ id: LOOSE_SECTION, name: '', depth: 1, articles: loose }] },
        ])
      : aliases.map(({ id, label, productId, topicId }) => ({ id, label, shelves: libraries.get(productId)?.shelves.under(topicId) ?? [] }));
  return sections.filter((section) => section.shelves.length > 0);
}

export interface AcademyView {
  /** The one its product gave it (§8). `null` while it has none, and for a group, which has several. */
  readonly name: string | null;
  /** Those of every product they read. */
  readonly paths: readonly OfferedPath[];
  /** The one of them they go on with, whole; `null` when none is left. */
  readonly current: CustomerPathView | null;
  readonly sections: ReadonlyArray<{ readonly id: string; readonly label: string | null; readonly articleCount: number }>;
  /** How many there are in «Mis certificados» (§8), which is not told of while it is empty. */
  readonly certificateCount: number;
  /** Whether they see what the people of their company completed and passed (§10). */
  readonly companyProgress: boolean;
}

/** ADR-0170 §2, §5, §8: what a customer finds when they open the academy: its paths, the one they go on with, and its sections with something to read. */
export class GetAcademy {
  constructor(private readonly deps: AcademyDeps) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<AcademyView> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return { name: null, paths: [], current: null, sections: [], certificateCount: 0, companyProgress: false };
    const academy = found.unwrap();
    const { productIds, aliases } = academy;
    const [productId] = aliases === undefined ? productIds : [];
    const [names, libraries, paths, exams, certifying, progress, issued, showingCompany] = await Promise.all([
      this.deps.settings.academyNames(productIds),
      librariesOf(this.deps, productIds),
      this.deps.paths.listPublished(productIds),
      this.deps.exams.askedOfPaths(productIds),
      this.deps.exams.certifyingArticles(productIds),
      progressOf(this.deps.progress, actor, productIds),
      actor.type === 'CONTACT' ? this.deps.certificates.listOf(actor.contactId, productIds) : [],
      showingCompanyTo(this.deps.settings, actor, productIds),
    ]);
    const giving = { names, articles: new Map([...libraries].map(([id, { articles }]) => [id, articles])), certifying, paths, exams };
    return {
      name: productId === undefined ? null : (names.get(productId) ?? null),
      ...offeredPaths(giving, progress),
      sections: sectionsOf(libraries, academy).map(({ id, label, shelves }) => ({ id, label, articleCount: articlesOn(shelves).length })),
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
  constructor(private readonly deps: Pick<AcademyDeps, 'articles' | 'customers' | 'topics' | 'progress'>) {}

  async execute({ actor, sectionId }: { readonly actor: ActorRef; readonly sectionId: string }): Promise<Result<AcademySectionView, AcademySectionNotFoundError>> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return Err(new AcademySectionNotFoundError());
    const academy = found.unwrap();
    const asked = canonicalUuid(sectionId) ?? sectionId;
    const alias = academy.aliases?.find(({ id }) => id === asked);
    const productIds = academy.aliases === undefined ? academy.productIds : alias === undefined ? [] : [alias.productId];
    const [libraries, progress] = await Promise.all([librariesOf(this.deps, productIds), progressOf(this.deps.progress, actor, productIds)]);
    const section = sectionsOf(libraries, academy).find(({ id }) => id === asked);
    if (section === undefined) return Err(new AcademySectionNotFoundError());
    const [[own, ...inside], told] = [section.shelves, inAcademy(progress)];
    return Ok({ id: section.id, label: section.label, articles: (own?.articles ?? []).map(told), topics: inside.map(({ id, name, depth, articles }) => ({ id, name, depth: depth - 1, articles: articles.map(told) })) });
  }
}

export interface SearchArticlesQuery {
  readonly actor: ActorRef;
  /** What the customer looks for. It goes no further than the search: never into a store, an event, an error, a log or a trace. */
  readonly text: string;
  /** That of the page. */
  readonly language?: ArticleLanguage | undefined;
}

/** What a search finds: an article of the academy, and a piece of it that says what was looked for. */
export type FoundAcademyArticle = AcademyArticle & Pick<QuotedArticle, 'excerpt'>;

/** ADR-0170 §8, §11: the articles that say what a customer looks for, of every product they read. It answers nothing, never an error, to whoever reads none. */
export class SearchArticles {
  constructor(private readonly deps: { readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>; readonly progress: Pick<LearningProgressStore, 'of'>; readonly search: Pick<ArticleSearch, 'quote'>; readonly clock: Clock }) {}

  async execute({ actor, text, language }: SearchArticlesQuery): Promise<readonly FoundAcademyArticle[]> {
    const academy = await this.deps.customers.academyOf(actor);
    if (academy.isNone()) return [];
    const { productIds } = academy.unwrap();
    const [found, progress] = await Promise.all([this.deps.search.quote({ productIds, text, language, at: this.deps.clock.now() }), progressOf(this.deps.progress, actor, productIds)]);
    return found.map(({ article, excerpt }) => ({ ...inAcademy(progress)(article), excerpt }));
  }
}
