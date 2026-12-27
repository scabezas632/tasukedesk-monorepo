import type { MonitoredService, MonitoringConnection, MonitoringConnectionSummary, MonitoringSignal, MonitoringSignalOutcome } from '@tasuke/sdk';

export const NOW = Date.parse('2026-12-26T12:00:00.000Z');
export const URL_SIGNALS = 'https://desk.test/v1/monitoring/signals';

export const summary = (over: Partial<MonitoringConnectionSummary> = {}): MonitoringConnectionSummary => ({
  id: 'c1', tool: 'NEW_RELIC', name: 'New Relic producción', createdBy: { agentId: 'a1', displayName: 'Grace Hopper' }, createdAt: '2026-12-03T09:00:00.000Z', lastSignalAt: '2026-12-26T11:48:00.000Z', revokedAt: null, ignored: 0, ...over,
});

export const connection = (over: Partial<MonitoringConnection> = {}): MonitoringConnection => ({
  ...summary(), serviceLabel: null, keyPrefix: '8f2a41c09be70d13', keyCreatedAt: '2026-12-03T09:00:00.000Z', previousKeyValidUntil: null, signalsUrl: URL_SIGNALS, ignored: 0, ...over,
});

export const outcome = (over: Partial<MonitoringSignalOutcome> = {}): MonitoringSignalOutcome => ({ did: 'DRAFTED', bulletin: { id: 'b1', title: 'Problemas en Ingreso', components: 1 }, left: null, ...over });

/** Its work is done, unless it was ignored. */
export const signal = (over: Partial<MonitoringSignal> = {}): MonitoringSignal => ({
  id: 's1', receivedAt: '2026-12-26T11:05:00.000Z', kind: 'FIRED', word: 'fired', services: ['ibuilder-auth'], ignored: null, outcome: over.ignored ? null : outcome(), ...over,
});

export const service = (over: Partial<MonitoredService> = {}): MonitoredService => ({
  id: 's1', name: 'ibuilder-auth', components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder' }], lastAlertAt: '2026-12-26T09:12:00.000Z', lastAlertBy: { id: 'c1', name: 'New Relic producción', tool: 'NEW_RELIC' }, ...over,
});
