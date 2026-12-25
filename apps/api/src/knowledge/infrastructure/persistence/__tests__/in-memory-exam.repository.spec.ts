import { describe } from 'vitest';
import { InMemoryExamRepository } from '../../../../../test/fakes/in-memory-exam.repository.js';
import { examRepositoryContract } from './exam.repository.contract.js';

describe('the in-memory store of the exams', () => {
  examRepositoryContract(() => {
    const exams = new InMemoryExamRepository();
    return Promise.resolve({ exams, reset: () => Promise.resolve(), events: () => Promise.resolve(exams.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
