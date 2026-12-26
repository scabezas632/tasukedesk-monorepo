import type { ArticleRepository, SuggestableArticle } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import { readIn } from '../domain/reading-language.js';
import { shelvesOf } from '../domain/topic-shelves.js';
import type { TopicShelf, TopicShelves } from '../domain/topic-shelves.js';
import type { CustomerAcademy } from './ports/knowledge-customer.source.js';
import type { KnowledgeTopicDirectory } from './ports/knowledge-topic.directory.js';

/** The section of what no topic leads to. A group has none: what no alias leads to is found by searching. */
export const LOOSE_SECTION = 'other';

/** What the customers read now of a product, and how they go through it. */
interface Library {
  readonly articles: readonly SuggestableArticle[];
  readonly shelves: TopicShelves;
}

/** Each product with its articles in the language of whoever reads (ADR-0172 §2), whose titles put them in order. */
export async function librariesOf(
  { articles, topics }: { readonly articles: Pick<ArticleRepository, 'listPublished'>; readonly topics: KnowledgeTopicDirectory },
  productIds: readonly string[],
  language?: ArticleLanguage,
): Promise<ReadonlyMap<string, Library>> {
  return new Map(
    await Promise.all(
      productIds.map(async (productId) => {
        const [listed, tree] = await Promise.all([articles.listPublished(productId), topics.topicsOf(productId)]);
        const published = listed.map((article) => readIn(article, language));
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

export function sectionsOf(libraries: ReadonlyMap<string, Library>, { aliases }: CustomerAcademy): readonly Section[] {
  const sections =
    aliases === undefined
      ? [...libraries.values()].flatMap(({ shelves: { roots, under, loose } }): readonly Section[] => [
          ...roots.map(({ id, name }) => ({ id, label: name, shelves: under(id) })),
          { id: LOOSE_SECTION, label: null, shelves: loose.length === 0 ? [] : [{ id: LOOSE_SECTION, name: '', depth: 1, articles: loose }] },
        ])
      : aliases.map(({ id, label, productId, topicId }) => ({ id, label, shelves: libraries.get(productId)?.shelves.under(topicId) ?? [] }));
  return sections.filter((section) => section.shelves.length > 0);
}

