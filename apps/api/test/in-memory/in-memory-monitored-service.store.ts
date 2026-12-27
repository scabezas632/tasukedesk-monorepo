import type { MonitoredServiceReader, MonitoredServiceRow } from '../../src/bulletins/application/ports/monitored-service.reader.js';
import { MonitoredService, serviceKey } from '../../src/bulletins/domain/monitored-service.js';
import type { MonitoredServiceSnapshot } from '../../src/bulletins/domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../../src/bulletins/domain/monitored-service.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

type Alert = NonNullable<MonitoredServiceRow['lastAlert']>;

/** The same contract as the Mongo store of the services of the monitoring: one per name, whatever its case. */
export class InMemoryMonitoredServiceStore implements MonitoredServiceRepository, MonitoredServiceReader {
  private readonly rows = new TenantRows<MonitoredServiceSnapshot>();
  private readonly alerts = new TenantRows<Alert>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<MonitoredService>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(MonitoredService.fromSnapshot(row)));
  }

  findByNames(names: readonly string[]): Promise<readonly MonitoredService[]> {
    return Promise.resolve(this.named(names).map((row) => MonitoredService.fromSnapshot(row)));
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.values().length);
  }

  save(service: MonitoredService): Promise<Result<void, ConcurrencyError>> {
    const snapshot = service.toSnapshot();
    const taken = this.named([snapshot.name]).some((row) => row.id !== snapshot.id);
    if (taken || (this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('MonitoredService', snapshot.id)));
    if (service.isRemoved) {
      this.rows.delete(snapshot.id);
      this.alerts.delete(snapshot.id);
    } else {
      this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    }
    this.outbox.push(...service.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  keepArrived(service: MonitoredService): Promise<void> {
    const snapshot = service.toSnapshot();
    if (this.named([snapshot.name]).length === 0) this.rows.set(snapshot.id, { ...snapshot, version: 1 });
    return Promise.resolve();
  }

  recordAlert(names: readonly string[], alert: Alert): Promise<void> {
    for (const { id } of this.named(names)) {
      const last = this.alerts.get(id);
      if (last === undefined || last.at < alert.at) this.alerts.set(id, alert);
    }
    return Promise.resolve();
  }

  list(): Promise<readonly MonitoredServiceRow[]> {
    const rows = this.rows.values().sort((a, b) => (serviceKey(a.name) < serviceKey(b.name) ? -1 : 1));
    return Promise.resolve(rows.map(({ id, name, componentIds }) => ({ id, name, componentIds, lastAlert: this.alerts.get(id) ?? null })));
  }

  private named(names: readonly string[]): MonitoredServiceSnapshot[] {
    const keys = new Set(names.map(serviceKey));
    return this.rows.values().filter((row) => keys.has(serviceKey(row.name)));
  }
}
