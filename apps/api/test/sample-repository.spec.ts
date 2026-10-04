import { describe } from 'vitest';
import { InMemorySampleRepository } from './support/sample/in-memory-sample.repository.js';
import { sampleRepositoryContract } from './support/sample/sample-repository.contract.js';

describe('InMemorySampleRepository', () => {
  sampleRepositoryContract(() => Promise.resolve({ repository: new InMemorySampleRepository(), reset: () => Promise.resolve() }));
});
