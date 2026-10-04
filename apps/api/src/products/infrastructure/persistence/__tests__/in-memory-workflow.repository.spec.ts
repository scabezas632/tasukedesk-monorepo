import { InMemoryWorkflowRepository } from '../../../../../test/in-memory/in-memory-workflow.repository.js';
import { describe, workflowRepositoryContract } from './workflow.repository.contract.js';

describe('InMemoryWorkflowRepository', () => {
  workflowRepositoryContract(() => {
    const repository = new InMemoryWorkflowRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
