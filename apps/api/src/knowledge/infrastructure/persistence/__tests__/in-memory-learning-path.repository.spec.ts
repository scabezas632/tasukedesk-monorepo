import { describe } from 'vitest';
import { InMemoryLearningPathRepository } from '../../../../../test/fakes/in-memory-learning-path.repository.js';
import { learningPathRepositoryContract } from './learning-path.repository.contract.js';

describe('the in-memory store of the paths', () => {
  learningPathRepositoryContract(() => {
    const learningPaths = new InMemoryLearningPathRepository();
    return Promise.resolve({ learningPaths, reset: () => Promise.resolve(), events: () => Promise.resolve(learningPaths.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
