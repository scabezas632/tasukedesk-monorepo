import { describe } from 'vitest';
import { InMemoryMonitoredServiceStore } from '../../../../../test/in-memory/in-memory-monitored-service.store.js';
import { monitoredServiceStoreContract } from './monitored-service.store.contract.js';

describe('the in-memory store of the services of the monitoring', () => {
  monitoredServiceStoreContract(() => {
    const store = new InMemoryMonitoredServiceStore();
    return Promise.resolve({ store, reset: () => Promise.resolve(), events: () => Promise.resolve(store.outbox.map((event) => event.type)) });
  });
});
