import { describe } from 'vitest';
import { InMemoryArticleImageRepository } from '../../../../../test/fakes/in-memory-article-image.repository.js';
import { articleImageRepositoryContract } from './article-image.repository.contract.js';

describe('the in-memory rows of the images of the articles', () => {
  articleImageRepositoryContract(() => Promise.resolve(new InMemoryArticleImageRepository()));
});
