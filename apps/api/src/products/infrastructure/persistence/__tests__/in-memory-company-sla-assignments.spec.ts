import { describe } from 'vitest';
import { InMemoryCompanySlaAssignments } from '../../../../../test/in-memory/in-memory-company-sla-assignments.js';
import { companySlaAssignmentsContract } from './company-sla-assignments.contract.js';

describe('InMemoryCompanySlaAssignments', () => {
  const store = new InMemoryCompanySlaAssignments();
  companySlaAssignmentsContract(() => Promise.resolve({ store, reset: () => Promise.resolve(store.clear()) }));
});
