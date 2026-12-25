import { describe } from 'vitest';
import { InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../../test/fakes/in-memory-article-file.repository.js';
import { articleFileRepositoryContract, articleImage, articleVideo, articleVideoRepositoryContract } from './article-file.repository.contract.js';

describe('the in-memory rows of the images of the articles', () => {
  articleFileRepositoryContract(() => Promise.resolve(new InMemoryArticleImageRepository()), articleImage);
});

describe('the in-memory rows of the videos of the articles', () => {
  articleFileRepositoryContract(() => Promise.resolve(new InMemoryArticleVideoRepository()), articleVideo);
  articleVideoRepositoryContract(() => Promise.resolve(new InMemoryArticleVideoRepository()));
});
