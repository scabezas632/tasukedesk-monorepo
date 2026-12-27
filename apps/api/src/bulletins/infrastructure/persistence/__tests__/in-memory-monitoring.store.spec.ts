import { describe } from 'vitest';
import { InMemoryMonitoringStore } from '../../../../../test/in-memory/in-memory-monitoring.store.js';
import { monitoringConnectionStoreContract } from './monitoring-connection.store.contract.js';
import { monitoringSignalStoreContract } from './monitoring-signal.store.contract.js';

describe('the in-memory store of the monitoring', () => {
  const store = new InMemoryMonitoringStore();
  const reset = () => Promise.resolve(store.clear());
  monitoringConnectionStoreContract(() => Promise.resolve({ store, reset, events: () => Promise.resolve(store.outbox.map((event) => event.type)) }));
  monitoringSignalStoreContract(() => Promise.resolve({ signals: store.signals, connections: store, reset }));
});
