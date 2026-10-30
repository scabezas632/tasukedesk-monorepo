import { describe } from 'vitest';
import { InMemoryCompanyTagAssignments } from '../../../../../test/in-memory/in-memory-company-tag-assignments.js';
import { companyTagAssignmentsContract } from './company-tag-assignments.contract.js';

describe('InMemoryCompanyTagAssignments', () => {
  const store = new InMemoryCompanyTagAssignments();
  companyTagAssignmentsContract(() => Promise.resolve({ store, reset: () => Promise.resolve(store.clear()) }));
});
