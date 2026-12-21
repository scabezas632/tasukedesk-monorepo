import { describe } from 'vitest';
import { InMemoryEscalationRepository } from '../../../../../test/in-memory/in-memory-escalation.repository.js';
import { escalationRepositoryContract } from './escalation.repository.contract.js';

describe('InMemoryEscalationRepository', () => {
  const store = new InMemoryEscalationRepository();
  escalationRepositoryContract(() => Promise.resolve({ repository: store, queue: store, copies: store, reset: () => Promise.resolve(store.clear()) }));
});
