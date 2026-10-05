import { describe } from 'vitest';
import { InMemoryAgentReader } from '../../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { agentReaderContract } from './agent.reader.contract.js';

describe('InMemoryAgentReader', () =>
  agentReaderContract(() => {
    let repository = new InMemoryAgentRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryAgentReader(repository); },
      reset: () => { repository = new InMemoryAgentRepository(); return Promise.resolve(); },
    });
  }));
