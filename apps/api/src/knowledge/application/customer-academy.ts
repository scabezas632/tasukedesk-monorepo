import type { Clock } from '../../shared/kernel/clock.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AcademySectionNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { articlesOn, shelvesOf } from '../domain/topic-shelves.js';
import type { TopicShelf, TopicShelves } from '../domain/topic-shelves.js';
import { offerOf } from './customer-articles.js';
import type { OfferedArticle } from './customer-articles.js';
import type { ArticleSearch } from './ports/article-search.js';
import type { CustomerAcademy, KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

/** The section of what no topic leads to. A group has none: what no alias leads to is found by searching. */
export const LOOSE_SECTION = 'other';
/** A bound ADR-0170 does not fix: how many articles of each section are seen before going into it. */
export const ARTICLES_SHOWN_IN_SECTION = 5;

export interface AcademyDeps {
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>;
  readonly topics: KnowledgeTopicDirectory;
}

/** What a customer goes through the academy by: a topic nothing contains, an alias of their group, or what no topic leads to, which has no name. */
interface Section {
  readonly id: string;
  readonly label: string | null;
  /** The section itself and, after it, the topics inside. */
  readonly shelves: readonly TopicShelf[];
}

async function sectionsOf({ articles, topics }: AcademyDeps, { productIds, aliases }: CustomerAcademy): Promise<readonly Section[]> {
  const named = new Set(aliases === undefined ? productIds : aliases.map(({ productId }) => productId));
  const shelves = new Map<string, TopicShelves>(await Promise.all([...named].map(async (productId) => [productId, shelvesOf(...(await Promise.all([topics.topicsOf(productId), articles.listPublished(productId)])))] as const)));
  const sections =
    aliases === undefined
      ? [...shelves.values()].flatMap(({ roots, under, loose }): readonly Section[] => [
          ...roots.map(({ id, name }) => ({ id, label: name, shelves: under(id) })),
          { id: LOOSE_SECTION, label: null, shelves: loose.length === 0 ? [] : [{ id: LOOSE_SECTION, name: '', depth: 1, articles: loose }] },
        ])
      : aliases.map(({ id, label, productId, topicId }) => ({ id, label, shelves: shelves.get(productId)?.under(topicId) ?? [] }));
  return sections.filter((section) => section.shelves.length > 0);
}

export interface AcademyView {
  /** The one its product gave it (§8). `null` while it has none, and for a group, which has several. */
  readonly name: string | null;
  readonly sections: ReadonlyArray<{ readonly id: string; readonly label: string | null; readonly articleCount: number; readonly articles: readonly OfferedArticle[] }>;
}

/** ADR-0170 §2, §8: what a customer finds when they open the academy: its sections with something to read, and the first articles of each. */
export class GetAcademy {
  constructor(private readonly deps: AcademyDeps) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<AcademyView> {
    const found = await this.deps.customers.academyOf(actor);
    if (found.isNone()) return { name: null, sections: [] };
    const academy = found.unwrap();
    const [productId] = academy.aliases === undefined ? academy.productIds : [];
    const [name, sections] = await Promise.all([productId === undefined ? null : this.deps.settings.of(productId).then(({ values }) => values.academyName), sectionsOf(this.deps, academy)]);
    return {
      name,
      sections: sections.map(({ id, label, shelves }) => {
        const articles = articlesOn(shelves);
        return { id, label, articleCount: articles.length, articles: articles.slice(0, ARTICLES_SHOWN_IN_SECTION).map(offerOf) };
      }),
    };
  }
}

export interface AcademySectionView {
  readonly id: string;
  readonly label: string | null;
  /** Those directly in it. */
  readonly articles: readonly OfferedArticle[];
  /** The topics inside it, each after the one that contains it; `depth` is 1 for those directly in the section. */
  readonly topics: ReadonlyArray<{ readonly id: string; readonly name: string; readonly depth: number; readonly articles: readonly OfferedArticle[] }>;
}

/** ADR-0170 §8: a section whole. */
export class GetAcademySection {
  constructor(private readonly deps: AcademyDeps) {}

  async execute({ actor, sectionId }: { readonly actor: ActorRef; readonly sectionId: string }): Promise<Result<AcademySectionView, AcademySectionNotFoundError>> {
    const academy = await this.deps.customers.academyOf(actor);
    const asked = canonicalUuid(sectionId) ?? sectionId;
    const section = academy.isSome() ? (await sectionsOf(this.deps, academy.unwrap())).find(({ id }) => id === asked) : undefined;
    if (section === undefined) return Err(new AcademySectionNotFoundError());
    const [own, ...inside] = section.shelves;
    return Ok({ id: section.id, label: section.label, articles: (own?.articles ?? []).map(offerOf), topics: inside.map(({ id, name, depth, articles }) => ({ id, name, depth: depth - 1, articles: articles.map(offerOf) })) });
  }
}

export interface SearchArticlesQuery {
  readonly actor: ActorRef;
  /** What the customer looks for. It goes no further than the search: never into a store, an event, an error, a log or a trace. */
  readonly text: string;
  /** That of the page. */
  readonly language?: ArticleLanguage | undefined;
}

/** ADR-0170 §8, §11: the articles that say what a customer looks for, of every product they read. It answers nothing, never an error, to whoever reads none. */
export class SearchArticles {
  constructor(private readonly deps: { readonly customers: Pick<KnowledgeCustomerSource, 'academyOf'>; readonly search: ArticleSearch; readonly clock: Clock }) {}

  async execute({ actor, text, language }: SearchArticlesQuery): Promise<readonly OfferedArticle[]> {
    const academy = await this.deps.customers.academyOf(actor);
    if (academy.isNone()) return [];
    return (await this.deps.search.find({ productIds: academy.unwrap().productIds, text, language, at: this.deps.clock.now() })).map(offerOf);
  }
}
