import { describe } from 'vitest';
import { InMemoryBulletinCustomers } from '../../../../../test/in-memory/in-memory-bulletin-customers.js';
import { bulletinCustomersContract } from './bulletin-customers.contract.js';

describe('InMemoryBulletinCustomers', () => {
  bulletinCustomersContract(() => {
    const customers = new InMemoryBulletinCustomers();
    return Promise.resolve({
      customers,
      put: (customer) => Promise.resolve(customers.put(customer)),
      remove: (contactId) => Promise.resolve(customers.remove(contactId)),
      reset: () => Promise.resolve(),
    });
  });
});
