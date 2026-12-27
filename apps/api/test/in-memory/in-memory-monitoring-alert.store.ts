import type { MonitoringAlerts } from '../../src/bulletins/application/ports/monitoring-alerts.js';
import { servicesOf } from '../../src/bulletins/domain/incident-alerts.js';
import type { AlertedService } from '../../src/bulletins/domain/incident-alerts.js';
import type { MonitoringAlert } from '../../src/bulletins/domain/monitoring-alert.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** The same contract as the Mongo store of the alerts of the monitoring. */
export class InMemoryMonitoringAlertStore implements MonitoringAlerts {
  private readonly rows = new TenantRows<MonitoringAlert>();

  latest(connectionId: string, hash: string): Promise<Option<MonitoringAlert>> {
    const [last] = this.newest((one) => one.connectionId === connectionId && one.alert.hash === hash);
    return Promise.resolve(last === undefined ? None : Some(last));
  }

  keep(alert: MonitoringAlert): Promise<void> {
    this.rows.set(alert.id, alert);
    return Promise.resolve();
  }

  of(bulletinId: string, limit: number): Promise<readonly MonitoringAlert[]> {
    return Promise.resolve(this.newest((one) => one.bulletinId === bulletinId).slice(0, limit));
  }

  move(fromBulletinIds: readonly string[], toBulletinId: string): Promise<void> {
    for (const alert of this.newest((one) => fromBulletinIds.includes(one.bulletinId))) this.rows.set(alert.id, { ...alert, bulletinId: toBulletinId });
    return Promise.resolve();
  }

  activeServices(bulletinId: string): Promise<readonly AlertedService[]> {
    const active = this.newest((one) => one.bulletinId === bulletinId && one.recoveredAt === null);
    return Promise.resolve(servicesOf(active.flatMap(({ services, firstFiredAt }) => services.map((name) => ({ name, since: firstFiredAt })))));
  }

  clear(): void {
    this.rows.clear();
  }

  private newest(matches: (alert: MonitoringAlert) => boolean): MonitoringAlert[] {
    return this.rows.values().filter(matches).sort((a, b) => (a.id < b.id ? 1 : -1));
  }
}
