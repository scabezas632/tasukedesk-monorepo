import { describe } from 'vitest';
import { InMemoryAgentSessionRepository } from '../../../../../test/in-memory/in-memory-agent-session.repository.js';
import { agentSessionRepositoryContract } from './agent-session.repository.contract.js';

describe('InMemoryAgentSessionRepository', () =>
  agentSessionRepositoryContract(() => {
    let current = new InMemoryAgentSessionRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryAgentSessionRepository(); return Promise.resolve(); },
      eventTypes: () => Promise.resolve(current.outbox.map((e) => e.type)),
      events: () => Promise.resolve(current.outbox.map((e) => ({ type: e.type, payload: e.payload }))),
    });
  }));
