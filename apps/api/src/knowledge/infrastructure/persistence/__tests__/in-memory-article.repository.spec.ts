import { describe } from 'vitest';
import { InMemoryArticleEditingStore } from '../../../../../test/fakes/in-memory-article-editing.store.js';
import { InMemoryArticleRepository, InMemoryArticleVersionRepository } from '../../../../../test/fakes/in-memory-article.repository.js';
import { articleStoreContract } from './article.repository.contract.js';

describe('the in-memory stores of the articles', () => {
  articleStoreContract(() => {
    const articles = new InMemoryArticleRepository();
    return Promise.resolve({
      articles,
      versions: new InMemoryArticleVersionRepository(),
      editing: new InMemoryArticleEditingStore(),
      reset: () => Promise.resolve(),
      events: () => Promise.resolve(articles.outbox.map(({ type, payload }) => ({ type, payload }))),
    });
  });
});
