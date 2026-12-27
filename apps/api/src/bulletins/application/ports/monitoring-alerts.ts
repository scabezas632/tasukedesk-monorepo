import type { Option } from '../../../shared/kernel/result.js';
import type { MonitoringAlert } from '../../domain/monitoring-alert.js';

/** The alerts of the incidents of the organization (ADR-0173 §6), which stay as long as they do. Internal: nothing of them reaches a customer, an event or a log. */
export interface MonitoringAlerts {
  /** The last one of that connection with that identifier (`MonitoringAlert.alert.hash`). */
  latest(connectionId: string, hash: string): Promise<Option<MonitoringAlert>>;
  /** Keeps it as it is now. It joins the unit of work in progress. */
  keep(alert: MonitoringAlert): Promise<void>;
  /** Those of an incident, the newest first, up to `limit`. */
  of(bulletinId: string, limit: number): Promise<readonly MonitoringAlert[]>;
}
