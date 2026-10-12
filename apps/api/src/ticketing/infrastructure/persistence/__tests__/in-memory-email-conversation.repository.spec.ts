import { describe } from 'vitest';
import { InMemoryEmailConversationRepository } from '../../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { emailConversationRepositoryContract } from './email-conversation.repository.contract.js';

describe('InMemoryEmailConversationRepository', () =>
  emailConversationRepositoryContract(() => {
    let current = new InMemoryEmailConversationRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryEmailConversationRepository(); return Promise.resolve(); },
    });
  }));
