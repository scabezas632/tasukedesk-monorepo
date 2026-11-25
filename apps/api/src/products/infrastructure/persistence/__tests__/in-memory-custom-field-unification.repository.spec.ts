import { InMemoryCustomFieldUnificationRepository } from '../../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { customFieldUnificationRepositoryContract, describe } from './custom-field-unification.repository.contract.js';

describe('InMemoryCustomFieldUnificationRepository', () => {
  customFieldUnificationRepositoryContract(() => Promise.resolve({ repository: new InMemoryCustomFieldUnificationRepository(), reset: () => Promise.resolve() }));
});
