import { describe } from 'vitest';
import { InMemoryEscalationRepository } from '../../../../../test/in-memory/in-memory-escalation.repository.js';
import { escalationRepositoryContract } from './escalation.repository.contract.js';
import { sortedEscalationWalkContract } from './sorted-escalation-walk.contract.js';

describe('InMemoryEscalationRepository', () => {
  const store = new InMemoryEscalationRepository();
  escalationRepositoryContract(() => Promise.resolve({ repository: store, queue: store, copies: store, repairs: store, reset: () => Promise.resolve(store.clear()) }));
  sortedEscalationWalkContract(() => Promise.resolve(new InMemoryEscalationRepository()));
});
