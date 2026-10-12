import { describe } from 'vitest';
import { InMemorySetupCodeStore } from '../../../../../test/in-memory/in-memory-setup-code.store.js';
import { setupCodeStoreContract } from './setup-code.store.contract.js';

describe('InMemorySetupCodeStore', () =>
  setupCodeStoreContract(() => {
    let current = new InMemorySetupCodeStore();
    return Promise.resolve({
      get store() { return current; },
      reset: () => { current = new InMemorySetupCodeStore(); return Promise.resolve(); },
    });
  }));
