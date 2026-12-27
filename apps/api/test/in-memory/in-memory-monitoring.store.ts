import { LISTED_REVOKED_CONNECTIONS } from '../../src/bulletins/application/ports/monitoring-connection.reader.js';
import type { MonitoringConnectionReader, MonitoringConnectionRow } from '../../src/bulletins/application/ports/monitoring-connection.reader.js';
import type { MonitoringSignals } from '../../src/bulletins/application/ports/monitoring-signals.js';
import { MonitoringConnection } from '../../src/bulletins/domain/monitoring-connection.js';
import type { MonitoringConnectionSnapshot } from '../../src/bulletins/domain/monitoring-connection.js';
import type { MonitoringConnectionRepository } from '../../src/bulletins/domain/monitoring-connection.repository.js';
import type { MonitoringSignal, SignalOutcome } from '../../src/bulletins/domain/monitoring-signal.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** The same contract as the Mongo store of the signals of the monitoring. */
class InMemoryMonitoringSignals implements MonitoringSignals {
  private readonly rows = new TenantRows<MonitoringSignal>();
  /** When each connection last heard from its tool. */
  private readonly last = new TenantRows<Date>();

  record(signal: MonitoringSignal): Promise<void> {
    this.rows.set(signal.id, signal);
    const last = this.lastOf(signal.connectionId);
    if (last === null || last < signal.receivedAt) this.last.set(signal.connectionId, signal.receivedAt);
    return Promise.resolve();
  }

  find(id: string): Promise<Option<MonitoringSignal>> {
    const signal = this.rows.get(id);
    return Promise.resolve(signal === undefined ? None : Some(signal));
  }

  conclude(id: string, outcome: SignalOutcome): Promise<void> {
    const signal = this.rows.get(id);
    if (signal !== undefined) this.rows.set(id, { ...signal, outcome });
    return Promise.resolve();
  }

  page({ connectionId, ignoredOnly, limit, after }: { readonly connectionId: string; readonly ignoredOnly: boolean; readonly limit: number; readonly after?: string }): Promise<readonly MonitoringSignal[]> {
    const wanted = this.rows.values().filter((one) => one.connectionId === connectionId && (!ignoredOnly || one.ignored !== null) && (after === undefined || one.id < after));
    return Promise.resolve(wanted.sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, limit));
  }

  ignoredSince(since: Date, connectionIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const { connectionId, ignored, receivedAt } of this.rows.values()) {
      if (connectionIds.includes(connectionId) && ignored !== null && receivedAt >= since) counts.set(connectionId, (counts.get(connectionId) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }

  lastOf(connectionId: string): Date | null {
    return this.last.get(connectionId) ?? null;
  }

  clear(): void {
    this.rows.clear();
    this.last.clear();
  }
}

/** The same contract as the Mongo store of the connections with the monitoring, with the one of the signals that arrived for them. */
export class InMemoryMonitoringStore implements MonitoringConnectionRepository, MonitoringConnectionReader {
  private readonly rows = new TenantRows<MonitoringConnectionSnapshot>();
  readonly signals = new InMemoryMonitoringSignals();
  readonly outbox: DomainEvent[] = [];

  connections(): MonitoringConnectionSnapshot[] {
    return this.rows.values();
  }

  findById(id: string): Promise<Option<MonitoringConnection>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(MonitoringConnection.fromSnapshot(row)));
  }

  findByKeyPrefix(prefix: string): Promise<Option<MonitoringConnection>> {
    const row = this.rows.values().find((one) => one.key.prefix === prefix || one.previousKey?.prefix === prefix);
    return Promise.resolve(row === undefined ? None : Some(MonitoringConnection.fromSnapshot(row)));
  }

  countInUse(): Promise<number> {
    return Promise.resolve(this.rows.values().filter((row) => row.revokedAt === null).length);
  }

  save(connection: MonitoringConnection): Promise<Result<void, ConcurrencyError>> {
    const snapshot = connection.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('MonitoringConnection', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  list(): Promise<readonly MonitoringConnectionRow[]> {
    const newest = this.rows.values().sort((a, b) => (a.id < b.id ? 1 : -1));
    const revoked = newest.filter((row) => row.revokedAt !== null).slice(0, LISTED_REVOKED_CONNECTIONS);
    return Promise.resolve([...newest.filter((row) => row.revokedAt === null), ...revoked].map((row) => this.rowOf(row)));
  }

  find(id: string): Promise<Option<MonitoringConnectionRow>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(this.rowOf(row)));
  }

  namesOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(new Map(this.connections().filter(({ id }) => ids.includes(id)).map(({ id, name }) => [id, name])));
  }

  clear(): void {
    this.rows.clear();
    this.signals.clear();
    this.outbox.length = 0;
  }

  private rowOf({ id, tool, name, serviceLabel, key, previousKey, createdBy, createdAt, revokedAt }: MonitoringConnectionSnapshot): MonitoringConnectionRow {
    return { id, tool, name, serviceLabel, keyPrefix: key.prefix, keyCreatedAt: key.createdAt, previousKeyValidUntil: previousKey?.validUntil ?? null, createdBy, createdAt, lastSignalAt: this.signals.lastOf(id), revokedAt };
  }
}
