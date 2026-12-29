import { ArticleLengths } from '../../src/knowledge/application/article-lengths.js';
import type { InMemoryArticleRepository } from '../fakes/in-memory-article.repository.js';
import { InMemoryArticleVideoRepository } from '../fakes/in-memory-article-file.repository.js';

/** The real lengths over articles in memory, with no videos unless they are given. */
export const lengthsOf = (articles: InMemoryArticleRepository, videos = new InMemoryArticleVideoRepository()): ArticleLengths => new ArticleLengths(articles, videos);
