import { describe } from 'vitest';
import { InMemoryExamAttemptStore } from '../../../../../test/fakes/in-memory-exam-attempt.store.js';
import { examAttemptStoreContract } from './exam-attempt.store.contract.js';

describe('the in-memory store of the attempts at an exam', () => {
  examAttemptStoreContract(() => Promise.resolve({ attempts: new InMemoryExamAttemptStore(), reset: () => Promise.resolve() }));
});
