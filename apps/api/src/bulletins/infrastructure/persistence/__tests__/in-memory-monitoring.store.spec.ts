import { describe } from 'vitest';
import { InMemoryMonitoringStore } from '../../../../../test/in-memory/in-memory-monitoring.store.js';
import { monitoringConnectionStoreContract } from './monitoring-connection.store.contract.js';

describe('the in-memory store of the monitoring', () => {
  const store = new InMemoryMonitoringStore();
  monitoringConnectionStoreContract(() => Promise.resolve({ store, reset: () => Promise.resolve(store.clear()), events: () => Promise.resolve(store.outbox.map((event) => event.type)) }));
});
