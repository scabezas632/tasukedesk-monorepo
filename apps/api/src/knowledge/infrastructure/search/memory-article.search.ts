import type { ArticleTermIndex } from '../../application/article-term-index.js';
import type { ArticleSearch, ArticleSearchText } from '../../application/ports/article-search.js';
import { searchArticles } from '../../domain/article-search.js';
import { lastWordOf } from '../../domain/article-terms.js';
import type { ArticleTerms } from '../../domain/article-terms.js';
import type { ArticleRepository, SuggestableArticle } from '../../domain/article.repository.js';

/** ADR-0170 §11: the search over the words that the process already keeps for the suggestions. Nothing of what is looked for leaves it. */
export class MemoryArticleSearch implements ArticleSearch {
  constructor(
    private readonly articles: Pick<ArticleRepository, 'listPublished'>,
    private readonly terms: Pick<ArticleTermIndex, 'termsOf'>,
  ) {}

  async find({ productIds, text, language, at }: ArticleSearchText): Promise<readonly SuggestableArticle[]> {
    if (lastWordOf(text) === undefined) return []; // not a word in it
    const shelves = await Promise.all(
      productIds.map(async (productId) => {
        const articles = await this.articles.listPublished(productId);
        return { articles, terms: await this.terms.termsOf(productId, articles) };
      }),
    );
    const said = new Map<string, ArticleTerms>(shelves.flatMap(({ terms }) => [...terms]));
    return searchArticles({ articles: shelves.flatMap(({ articles }) => articles), text, articleTerms: (id) => said.get(id), language, at });
  }
}
