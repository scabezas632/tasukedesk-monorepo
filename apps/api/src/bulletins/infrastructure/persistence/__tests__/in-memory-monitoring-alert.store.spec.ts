import { describe } from 'vitest';
import { InMemoryMonitoringAlertStore } from '../../../../../test/in-memory/in-memory-monitoring-alert.store.js';
import { monitoringAlertStoreContract } from './monitoring-alert.store.contract.js';

describe('the in-memory store of the alerts of the monitoring', () => {
  const alerts = new InMemoryMonitoringAlertStore();
  monitoringAlertStoreContract(() => Promise.resolve({ alerts, reset: () => Promise.resolve(alerts.clear()) }));
});
