import { describe } from 'vitest';
import { InMemorySignInAttemptStore } from '../../../../../test/in-memory/in-memory-sign-in-attempt.store.js';
import { signInAttemptStoreContract } from './sign-in-attempt.store.contract.js';

describe('InMemorySignInAttemptStore', () =>
  signInAttemptStoreContract(() => {
    let current = new InMemorySignInAttemptStore();
    // F46: a getter, so the store a test uses is the one its reset made (a captured value would keep the first store for every test).
    return Promise.resolve({
      get store() { return current; },
      reset: () => { current = new InMemorySignInAttemptStore(); return Promise.resolve(); },
    });
  }));
