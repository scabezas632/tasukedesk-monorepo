import { describe } from 'vitest';
import { InMemorySupportMailboxRepository } from '../../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { supportMailboxRepositoryContract } from './support-mailbox.repository.contract.js';

describe('InMemorySupportMailboxRepository', () =>
  supportMailboxRepositoryContract(() => {
    let current = new InMemorySupportMailboxRepository();
    return Promise.resolve({
      get repository() { return current; },
      get directory() { return current.directory; },
      reset: () => { current = new InMemorySupportMailboxRepository(); return Promise.resolve(); },
    });
  }));
