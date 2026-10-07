import { describe } from 'vitest';
import { InMemoryWorkflowReader } from '../../../../../test/in-memory/in-memory-workflow.reader.js';
import { InMemoryWorkflowRepository } from '../../../../../test/in-memory/in-memory-workflow.repository.js';
import { workflowReaderContract } from './workflow.reader.contract.js';

describe('InMemoryWorkflowReader', () =>
  workflowReaderContract(() => {
    let repository = new InMemoryWorkflowRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryWorkflowReader(repository); },
      reset: () => { repository = new InMemoryWorkflowRepository(); return Promise.resolve(); },
    });
  }));
