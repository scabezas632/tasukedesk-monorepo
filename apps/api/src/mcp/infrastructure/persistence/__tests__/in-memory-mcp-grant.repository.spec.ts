import { describe } from 'vitest';
import { InMemoryMcpGrantRepository } from '../../../../../test/in-memory/in-memory-mcp-grant.repository.js';
import { mcpGrantRepositoryContract } from './mcp-grant.repository.contract.js';

describe('InMemoryMcpGrantRepository', () => {
  let repository = new InMemoryMcpGrantRepository();
  mcpGrantRepositoryContract(() =>
    Promise.resolve({
      get repository() {
        return repository;
      },
      reset: () => {
        repository = new InMemoryMcpGrantRepository();
        return Promise.resolve();
      },
      events: () => Promise.resolve(repository.outbox.map((event) => ({ type: event.type, payload: event.payload }))),
    }),
  );
});
