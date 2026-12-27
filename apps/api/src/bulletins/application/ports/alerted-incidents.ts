import type { Option } from '../../../shared/kernel/result.js';
import type { Bulletin } from '../../domain/bulletin.js';
import type { IncidentAlerts, OpenIncident } from '../../domain/incident-alerts.js';

export interface AlertedIncident {
  readonly bulletin: Bulletin;
  /** `null`: no alert is of it. */
  readonly alerts: IncidentAlerts | null;
}

/**
 * The incidents of the organization as the monitoring sees them (ADR-0173 §6). What it reads and writes here joins the unit of work in progress: of a signal and a person who change
 * the same incident at once, one waits for the other.
 */
export interface AlertedIncidents {
  /** The drafts and the published ones that are not over, the newest first. Never a maintenance. */
  openIncidents(): Promise<readonly OpenIncident[]>;
  findAlerted(bulletinId: string): Promise<Option<AlertedIncident>>;
  /**
   * Keeps what is known of its alerts, beside what it says: its version stays, so a person who is writing it when an alert repeats itself or recovers is not told to read it again.
   * `save` never touches the alerts. Whoever writes them reads them first in the same unit of work: a signal and a person may write at once. `null`: no alert is of it any more.
   */
  keepAlerts(bulletinId: string, alerts: IncidentAlerts | null): Promise<void>;
  /** Of those bulletins, the ones that have any. */
  alertsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, IncidentAlerts>>;
}
