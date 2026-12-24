import { describe } from 'vitest';
import { InMemoryArticleReadingStore } from '../../../../../test/fakes/in-memory-article-reading.store.js';
import { articleReadingStoreContract } from './article-reading.store.contract.js';

describe('the in-memory store of what the customers read', () => {
  articleReadingStoreContract(() => Promise.resolve({ readings: new InMemoryArticleReadingStore(), reset: () => Promise.resolve() }));
});
