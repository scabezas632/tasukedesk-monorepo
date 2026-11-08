import { describe } from 'vitest';
import { InMemoryMcpAuthorizationCodeStore, InMemoryMcpAuthorizationTransactionStore } from '../../../../../test/in-memory/in-memory-mcp-authorization.stores.js';
import { mcpAuthorizationCodeStoreContract, mcpAuthorizationTransactionStoreContract } from './mcp-authorization.stores.contract.js';

describe('InMemoryMcpAuthorizationTransactionStore', () => {
  let store = new InMemoryMcpAuthorizationTransactionStore();
  mcpAuthorizationTransactionStoreContract(() =>
    Promise.resolve({
      get store() { return store; },
      reset: () => { store = new InMemoryMcpAuthorizationTransactionStore(); return Promise.resolve(); },
    }));
});

describe('InMemoryMcpAuthorizationCodeStore', () => {
  let store = new InMemoryMcpAuthorizationCodeStore();
  mcpAuthorizationCodeStoreContract(() =>
    Promise.resolve({
      get store() { return store; },
      reset: () => { store = new InMemoryMcpAuthorizationCodeStore(); return Promise.resolve(); },
    }));
});
