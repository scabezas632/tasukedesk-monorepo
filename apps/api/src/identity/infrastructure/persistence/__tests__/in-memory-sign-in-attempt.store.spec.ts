import { describe } from 'vitest';
import { InMemorySignInAttemptStore } from '../../../../../test/in-memory/in-memory-sign-in-attempt.store.js';
import { signInAttemptStoreContract } from './sign-in-attempt.store.contract.js';

describe('InMemorySignInAttemptStore', () => {
  let store = new InMemorySignInAttemptStore();
  signInAttemptStoreContract(() => Promise.resolve({ store, reset: () => { store = new InMemorySignInAttemptStore(); return Promise.resolve(); } }));
});
