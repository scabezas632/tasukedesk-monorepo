import { describe } from 'vitest';
import { InMemoryCompanySuggestionStore } from '../../../../../test/in-memory/in-memory-company-suggestion.store.js';
import { companySuggestionStoreContract } from './company-suggestion.store.contract.js';

describe('InMemoryCompanySuggestionStore', () => {
  let store = new InMemoryCompanySuggestionStore();
  companySuggestionStoreContract(() =>
    Promise.resolve({
      get store() { return store; },
      reset: () => { store = new InMemoryCompanySuggestionStore(); return Promise.resolve(); },
    }));
});
