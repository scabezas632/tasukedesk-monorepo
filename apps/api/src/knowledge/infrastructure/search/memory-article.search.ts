import type { ArticleTermIndex } from '../../application/article-term-index.js';
import type { SpokenText, SpokenWordIndex } from '../../application/spoken-word-index.js';
import type { ArticleSearch, ArticleSearchText, QuotedArticle } from '../../application/ports/article-search.js';
import { excerptOf, momentOf } from '../../domain/article-excerpt.js';
import { searchArticles } from '../../domain/article-search.js';
import type { FoundArticle } from '../../domain/article-search.js';
import { publishedTextsOf } from '../../domain/reading-language.js';
import type { ArticleLanguage } from '../../domain/article.js';
import { lastWordOf } from '../../domain/article-terms.js';
import type { ArticleRepository, SuggestableArticle } from '../../domain/article.repository.js';

/** What the video of an article says in a language; nothing without subtitles of the video it has now. */
type SpokenIn = (articleId: string, language: ArticleLanguage) => SpokenText | undefined;

/** ADR-0170 §11, ADR-0187: the search over the words that the process already keeps for the suggestions, and over what the videos say. Nothing of what is looked for leaves it. */
export class MemoryArticleSearch implements ArticleSearch {
  constructor(
    private readonly articles: Pick<ArticleRepository, 'listPublished' | 'publishedContents'>,
    private readonly terms: Pick<ArticleTermIndex, 'saidBy'>,
    private readonly spoken: Pick<SpokenWordIndex, 'find'>,
  ) {}

  /** For the agents, who look in what is written alone: only the academy looks in what the videos say (ADR-0187). */
  async find(query: ArticleSearchText): Promise<readonly SuggestableArticle[]> {
    return (await this.look(query, false)).found.map(({ article }) => article);
  }

  /** The process keeps the words of the articles, not their texts: it reads the ones it quotes, by their ids alone. */
  async quote(query: ArticleSearchText): Promise<readonly QuotedArticle[]> {
    const { found, spokenIn } = await this.look(query, true);
    const texts = await this.textsOf(query.productIds, found.filter(({ words }) => words.some(({ onlyInText }) => onlyInText)).map(({ article }) => article));
    return found.map(({ article, words }) => ({ article, excerpt: excerptOf({ summary: article.summary, text: texts.get(article.id), words }), moment: momentOf(spokenIn(article.id, article.language)?.cues ?? [], words) }));
  }

  private async look({ productIds, text, language, at }: ArticleSearchText, inVideos: boolean): Promise<{ readonly found: readonly FoundArticle[]; readonly spokenIn: SpokenIn }> {
    if (lastWordOf(text) === undefined) return { found: [], spokenIn: () => undefined }; // not a word in it
    const shelves = await Promise.all(
      productIds.map(async (productId) => {
        const articles = await this.articles.listPublished(productId);
        const { termsOf, captionsOf } = await this.terms.saidBy(productId, articles);
        const watched = inVideos ? articles.filter(({ video }) => video !== null) : [];
        const spoken = watched.length === 0 ? new Map<string, SpokenText>() : await this.spoken.find(productId, watched.flatMap((article) => publishedTextsOf(article).flatMap(({ language: of }) => captionsOf(article.id, of) ?? [])));
        const videos = new Map(watched.map(({ id, video }) => [id, video?.id]));
        const spokenIn: SpokenIn = (id, of) => {
          const said = spoken.get(captionsOf(id, of) ?? '');
          return said !== undefined && said.videoId === videos.get(id) ? said : undefined; // those of a video it had before no longer match
        };
        return { articles, termsOf, spokenIn };
      }),
    );
    const said = new Map(shelves.flatMap(({ articles, ...shelf }) => articles.map(({ id }) => [id, shelf] as const)));
    const spokenIn: SpokenIn = (id, of) => said.get(id)?.spokenIn(id, of);
    const found = searchArticles({ articles: shelves.flatMap(({ articles }) => articles), text, articleTerms: (id, of) => said.get(id)?.termsOf(id, of), spokenTerms: (id, of) => spokenIn(id, of)?.terms, language, at });
    return { found, spokenIn };
  }

  /** Each in the language it is told of. */
  private async textsOf(productIds: readonly string[], articles: readonly SuggestableArticle[]): Promise<ReadonlyMap<string, string>> {
    if (articles.length === 0) return new Map();
    const languages = new Map(articles.map(({ id, language }) => [id, language]));
    const read = await Promise.all(productIds.map((productId) => this.articles.publishedContents(productId, [...languages.keys()])));
    return new Map(read.flat().filter(({ id, language }) => languages.get(id) === language).map(({ id, content }) => [id, content.text]));
  }
}
