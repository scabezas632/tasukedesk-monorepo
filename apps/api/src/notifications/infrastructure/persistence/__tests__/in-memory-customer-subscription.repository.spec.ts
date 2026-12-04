import { describe } from 'vitest';
import { InMemoryCustomerSubscriptionRepository } from '../../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { customerSubscriptionRepositoryContract } from './customer-subscription.repository.contract.js';

describe('InMemoryCustomerSubscriptionRepository', () =>
  customerSubscriptionRepositoryContract(() => {
    let current = new InMemoryCustomerSubscriptionRepository();
    return Promise.resolve({
      get repository() { return current; },
      reset: () => { current = new InMemoryCustomerSubscriptionRepository(); return Promise.resolve(); },
    });
  }));
