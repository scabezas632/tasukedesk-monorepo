import { InMemoryContactRepository } from '../../../../../test/in-memory/in-memory-contact.repository.js';
import { contactRepositoryContract, describe } from './contact.repository.contract.js';

describe('InMemoryContactRepository', () => {
  contactRepositoryContract(() => {
    const repository = new InMemoryContactRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
