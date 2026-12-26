import type { ArticleTermIndex } from '../../application/article-term-index.js';
import type { ArticleSearch, ArticleSearchText, QuotedArticle } from '../../application/ports/article-search.js';
import { excerptOf } from '../../domain/article-excerpt.js';
import { searchArticles } from '../../domain/article-search.js';
import type { FoundArticle } from '../../domain/article-search.js';
import { lastWordOf } from '../../domain/article-terms.js';
import type { ArticleRepository, SuggestableArticle } from '../../domain/article.repository.js';

/** ADR-0170 §11: the search over the words that the process already keeps for the suggestions. Nothing of what is looked for leaves it. */
export class MemoryArticleSearch implements ArticleSearch {
  constructor(
    private readonly articles: Pick<ArticleRepository, 'listPublished' | 'publishedContents'>,
    private readonly terms: Pick<ArticleTermIndex, 'termsOf'>,
  ) {}

  async find(query: ArticleSearchText): Promise<readonly SuggestableArticle[]> {
    return (await this.look(query)).map(({ article }) => article);
  }

  /** The process keeps the words of the articles, not their texts: it reads the ones it quotes, by their ids alone. */
  async quote(query: ArticleSearchText): Promise<readonly QuotedArticle[]> {
    const found = await this.look(query);
    const texts = await this.textsOf(query.productIds, found.filter(({ words }) => words.some(({ onlyInText }) => onlyInText)).map(({ article }) => article));
    return found.map(({ article, words }) => ({ article, excerpt: excerptOf({ summary: article.summary, text: texts.get(article.id), words }) }));
  }

  private async look({ productIds, text, language, at }: ArticleSearchText): Promise<readonly FoundArticle[]> {
    if (lastWordOf(text) === undefined) return []; // not a word in it
    const shelves = await Promise.all(
      productIds.map(async (productId) => {
        const articles = await this.articles.listPublished(productId);
        return { articles, terms: await this.terms.termsOf(productId, articles) };
      }),
    );
    const said = new Map(shelves.flatMap(({ articles, terms }) => articles.map(({ id }) => [id, terms] as const)));
    return searchArticles({ articles: shelves.flatMap(({ articles }) => articles), text, articleTerms: (id, of) => said.get(id)?.(id, of), language, at });
  }

  /** Each in the language it is told of. */
  private async textsOf(productIds: readonly string[], articles: readonly SuggestableArticle[]): Promise<ReadonlyMap<string, string>> {
    if (articles.length === 0) return new Map();
    const languages = new Map(articles.map(({ id, language }) => [id, language]));
    const read = await Promise.all(productIds.map((productId) => this.articles.publishedContents(productId, [...languages.keys()])));
    return new Map(read.flat().filter(({ id, language }) => languages.get(id) === language).map(({ id, content }) => [id, content.text]));
  }
}
