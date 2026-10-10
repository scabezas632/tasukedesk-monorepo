import { describe } from 'vitest';
import { InMemoryAgentIdentityProviderRepository } from '../../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { agentIdentityProviderRepositoryContract } from './agent-identity-provider.repository.contract.js';

describe('InMemoryAgentIdentityProviderRepository', () =>
  agentIdentityProviderRepositoryContract(() => {
    let current = new InMemoryAgentIdentityProviderRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryAgentIdentityProviderRepository(); return Promise.resolve(); },
    });
  }));
