import { describe } from 'vitest';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { agentRepositoryContract } from './agent.repository.contract.js';

describe('InMemoryAgentRepository', () =>
  agentRepositoryContract(() => {
    let current = new InMemoryAgentRepository();
    return Promise.resolve({
      get repository() { return current; },
      get query() { return current; },
      reset: () => { current = new InMemoryAgentRepository(); return Promise.resolve(); },
    });
  }));
