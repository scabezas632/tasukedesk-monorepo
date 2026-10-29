import { describe } from 'vitest';
import { InMemoryWorkflowCanvasLayoutRepository } from '../../../../../test/in-memory/in-memory-workflow-canvas-layout.repository.js';
import { workflowCanvasLayoutRepositoryContract } from './workflow-canvas-layout.repository.contract.js';

describe('InMemoryWorkflowCanvasLayoutRepository', () => {
  const store = new InMemoryWorkflowCanvasLayoutRepository();
  workflowCanvasLayoutRepositoryContract(() => Promise.resolve({ store, reset: () => Promise.resolve(store.clear()) }));
});
