import { describe } from 'vitest';
import { InMemoryLearningPathRepository } from '../../../../../test/fakes/in-memory-learning-path.repository.js';
import { learningPathRepositoryContract } from './learning-path.repository.contract.js';

describe('the in-memory store of the learning paths', () => {
  learningPathRepositoryContract(() => {
    const paths = new InMemoryLearningPathRepository();
    return Promise.resolve({ paths, reset: () => Promise.resolve(), events: () => Promise.resolve(paths.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
