import { describe } from 'vitest';
import { InMemoryArticleShowingStore } from '../../../../../test/fakes/in-memory-article-showing.store.js';
import { articleShowingStoreContract } from './article-showing.store.contract.js';

describe('the in-memory store of how many times the articles were shown', () => {
  articleShowingStoreContract(() => Promise.resolve({ showings: new InMemoryArticleShowingStore(), reset: () => Promise.resolve() }));
});
