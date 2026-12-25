import { describe } from 'vitest';
import { InMemoryLearningProgressStore } from '../../../../../test/fakes/in-memory-learning-progress.store.js';
import { learningProgressStoreContract } from './learning-progress.store.contract.js';

describe('the in-memory store of what each person completed', () => {
  learningProgressStoreContract(() => Promise.resolve({ progress: new InMemoryLearningProgressStore(), reset: () => Promise.resolve() }));
});
