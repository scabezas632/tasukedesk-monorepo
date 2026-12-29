import { describe } from 'vitest';
import { InMemoryArticleCaptionsRepository, InMemoryArticleImageRepository, InMemoryArticleVideoRepository } from '../../../../../test/fakes/in-memory-article-file.repository.js';
import { InMemoryCaptionGenerationRepository } from '../../../../../test/fakes/in-memory-caption-generation.repository.js';
import { articleCaptions, articleCaptionsRepositoryContract, articleFileRepositoryContract, articleImage, articleVideo, articleVideoRepositoryContract } from './article-file.repository.contract.js';
import { captionGenerationRepositoryContract } from './caption-generation.repository.contract.js';

describe('the in-memory rows of the images of the articles', () => {
  articleFileRepositoryContract(() => Promise.resolve(new InMemoryArticleImageRepository()), articleImage);
});

describe('the in-memory rows of the videos of the articles', () => {
  articleFileRepositoryContract(() => Promise.resolve(new InMemoryArticleVideoRepository()), articleVideo);
  articleVideoRepositoryContract(() => Promise.resolve(new InMemoryArticleVideoRepository()));
});

describe('the in-memory subtitles being written for the videos', () => {
  captionGenerationRepositoryContract(() => {
    const videos = new InMemoryArticleVideoRepository();
    return Promise.resolve({ videos, generations: new InMemoryCaptionGenerationRepository(videos) });
  });
});

describe('the in-memory rows of the subtitles of the videos', () => {
  articleFileRepositoryContract(() => Promise.resolve(new InMemoryArticleCaptionsRepository()), articleCaptions);
  articleCaptionsRepositoryContract(() => Promise.resolve(new InMemoryArticleCaptionsRepository()));
});
