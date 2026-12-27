import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { MonitoringAlerts } from '../../application/ports/monitoring-alerts.js';
import { servicesOf } from '../../domain/incident-alerts.js';
import type { AlertedService } from '../../domain/incident-alerts.js';
import type { MonitoringAlert } from '../../domain/monitoring-alert.js';
import type { MonitoringAlertDoc } from './monitoring-alert.schema.js';

const toAlert = ({ _id, connectionId, alert, bulletinId, services, firstFiredAt, lastFiredAt, times, recoveredAt }: MonitoringAlertDoc): MonitoringAlert => ({
  id: fromBinary(_id),
  connectionId: fromBinary(connectionId),
  alert: { hash: alert.hash, shown: alert.shown },
  bulletinId: fromBinary(bulletinId),
  services,
  firstFiredAt,
  lastFiredAt,
  times,
  recoveredAt,
});

/** The alerts of the incidents (ADR-0173 §6). What a signal reads goes through the model, so it joins its unit of work. */
export class MongoMonitoringAlertStore implements MonitoringAlerts {
  constructor(private readonly alerts: TenantScopedCollection<MonitoringAlertDoc>) {}

  async latest(connectionId: string, hash: string): Promise<Option<MonitoringAlert>> {
    const doc = await this.alerts.findOne({ connectionId: toBinary(connectionId), 'alert.hash': hash }, { sort: { _id: -1 } });
    return doc === null ? None : Some(toAlert(doc));
  }

  async keep({ id, connectionId, bulletinId, alert, services, ...alertState }: MonitoringAlert): Promise<void> {
    const document = { connectionId: toBinary(connectionId), bulletinId: toBinary(bulletinId), alert: { ...alert }, services: [...services], ...alertState };
    await this.alerts.updateOne({ _id: toBinary(id) }, { $set: document }, { upsert: true });
  }

  async of(bulletinId: string, limit: number): Promise<readonly MonitoringAlert[]> {
    return (await this.alerts.find({ bulletinId: toBinary(bulletinId) }, { sort: { _id: -1 }, limit })).map(toAlert);
  }

  async move(fromBulletinIds: readonly string[], toBulletinId: string): Promise<void> {
    await this.alerts.updateMany({ bulletinId: { $in: fromBulletinIds.map(toBinary) } }, { $set: { bulletinId: toBinary(toBulletinId) } });
  }

  async activeServices(bulletinId: string): Promise<readonly AlertedService[]> {
    const active = { bulletinId: toBinary(bulletinId), recoveredAt: null };
    const named = await this.alerts.driver.aggregate<{ _id: string; since: Date }>(active, [{ $unwind: '$services' }, { $group: { _id: '$services', since: { $min: '$firstFiredAt' } } }]);
    return servicesOf(named.map(({ _id: name, since }) => ({ name, since })));
  }
}
