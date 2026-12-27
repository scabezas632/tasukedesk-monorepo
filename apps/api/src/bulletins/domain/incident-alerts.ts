import { broughtBy, serviceKey } from './monitored-service.js';
import type { MonitoredServiceSnapshot } from './monitored-service.js';
import { MAX_ALERT_SERVICES, withServices } from './monitoring-alert.js';
import type { Firing } from './monitoring-alert.js';

const CALM_MS = 60 * 60 * 1000;
const FORGOTTEN_MS = 24 * CALM_MS;

/** A service that some alerts name, since the first of them. */
export interface AlertedService {
  readonly name: string;
  readonly since: Date;
}

/**
 * What is known of the alerts of an incident without reading them one by one (ADR-0173 §6): there may be thousands. It is kept beside the incident, not in it: nobody who writes the
 * incident at that moment is told that it changed. Internal, as the alerts.
 */
export interface IncidentAlerts {
  readonly connectionIds: readonly string[];
  /** In the order they came: up to `MAX_ALERT_SERVICES`. */
  readonly services: readonly AlertedService[];
  readonly total: number;
  readonly active: number;
  readonly firstFiredAt: Date;
  readonly lastRecoveredAt: Date | null;
  /** The components that a person said that are not part of it: no alert of it suggests them again. */
  readonly ignored: readonly string[];
}

/** Each service once, since the first time it was named and in that order; those of one moment, by name. */
export function servicesOf(named: readonly AlertedService[]): readonly AlertedService[] {
  const oldest = named.toSorted((a, b) => a.since.getTime() - b.since.getTime() || (a.name < b.name ? -1 : 1));
  const seen = new Set<string>();
  return oldest.filter(({ name }) => !seen.has(serviceKey(name)) && seen.add(serviceKey(name)));
}

/** `before`: how the alert that fires was. */
export function withFiring(known: IncidentAlerts | null, { connectionId, services, at }: Firing, before: 'NEW' | 'ACTIVE' | 'RECOVERED'): IncidentAlerts {
  const alerts = known ?? { connectionIds: [], services: [], total: 0, active: 0, firstFiredAt: at, lastRecoveredAt: null, ignored: [] };
  return {
    ...alerts,
    connectionIds: [...new Set([...alerts.connectionIds, connectionId])],
    services: withServices(alerts.services.map(({ name }) => name), services).map((name, i) => alerts.services[i] ?? { name, since: at }), // those it had stay first
    total: alerts.total + (before === 'NEW' ? 1 : 0),
    active: alerts.active + (before === 'ACTIVE' ? 0 : 1),
  };
}

/** One of the active ones recovered. */
export const withRecovery = (alerts: IncidentAlerts, at: Date): IncidentAlerts => ({ ...alerts, active: alerts.active - 1, lastRecoveredAt: at });

export const withIgnored = (alerts: IncidentAlerts, componentIds: readonly string[]): IncidentAlerts => ({ ...alerts, ignored: [...new Set([...alerts.ignored, ...componentIds])] });

/** One of several incidents that somebody says that are one. */
export interface JoinedIncident {
  readonly componentIds: readonly string[];
  readonly alerts: IncidentAlerts | null;
}

/**
 * Those of the incident that stays once others are part of it. What one that goes names, or its alerts bring and nobody had decided there, is not left out any more, though it was of the
 * one that stays. What was left out of one that goes may be suggested again: whoever said so was looking at another incident. `table`: what is said of the services of those that go.
 * `null`: no alert is of any of them.
 */
export function joinedAlerts(stays: JoinedIncident, gone: readonly JoinedIncident[], table: readonly MonitoredServiceSnapshot[]): IncidentAlerts | null {
  const incidents = [stays, ...gone];
  const all = incidents.flatMap(({ alerts }) => alerts ?? []);
  if (all.length === 0) return null;
  const undecided = ({ alerts }: JoinedIncident) => (alerts === null ? [] : [...broughtBy(alerts.services.map(({ name }) => name), table).keys()].filter((id) => !alerts.ignored.includes(id)));
  const back = new Set([...incidents.flatMap(({ componentIds }) => componentIds), ...gone.flatMap(undecided)]);
  const recoveries = all.flatMap(({ lastRecoveredAt }) => lastRecoveredAt ?? []);
  return {
    connectionIds: [...new Set(all.flatMap(({ connectionIds }) => connectionIds))],
    services: servicesOf(all.flatMap(({ services }) => services)).slice(0, MAX_ALERT_SERVICES),
    total: all.reduce((sum, { total }) => sum + total, 0),
    active: all.reduce((sum, { active }) => sum + active, 0),
    firstFiredAt: new Date(Math.min(...all.map(({ firstFiredAt }) => firstFiredAt.getTime()))),
    lastRecoveredAt: recoveries.length === 0 ? null : new Date(Math.max(...recoveries.map(Number))),
    ignored: (stays.alerts?.ignored ?? []).filter((id) => !back.has(id)),
  };
}

/** Since when none of them is active; `null` while one is. */
export const recoveredSince = ({ active, lastRecoveredAt }: IncidentAlerts): Date | null => (active === 0 ? lastRecoveredAt : null);

/** When a draft of the monitoring that nobody publishes is discarded: a day after the last of its alerts recovered. `null` while one is active. */
export function discardsAt(alerts: IncidentAlerts): Date | null {
  const since = recoveredSince(alerts);
  return since === null ? null : new Date(since.getTime() + FORGOTTEN_MS);
}

/** Whether an alert that fires now is news for who publishes: the first one, or the first after an hour with all of them recovered. */
export function beginsToFail(known: IncidentAlerts | null, at: Date): boolean {
  if (known === null) return true;
  const since = recoveredSince(known);
  return since !== null && at.getTime() - since.getTime() >= CALM_MS;
}

/** A draft or a published incident that is not over, as an alert sees it. */
export interface OpenIncident {
  readonly id: string;
  readonly componentIds: readonly string[];
  /** Those of its alerts. */
  readonly services: readonly string[];
  /** The components that a person said that are not part of it. */
  readonly ignored: readonly string[];
}

/**
 * The incident an alert is of, among those that are open, the newest first: the one that names a component of the alert. When none does, one that already has an alert of the same
 * service, which suggests what it affects: unless a person said that it is not part of it. A service that keeps failing does not leave one more draft each time.
 */
export function incidentOf({ componentIds, services }: Pick<OpenIncident, 'componentIds' | 'services'>, open: readonly OpenIncident[]): string | undefined {
  const byComponent = open.find((incident) => incident.componentIds.some((id) => componentIds.includes(id)));
  if (byComponent !== undefined) return byComponent.id;
  const keys = new Set(services.map(serviceKey));
  const isApart = ({ ignored }: OpenIncident): boolean => componentIds.length > 0 && componentIds.every((id) => ignored.includes(id));
  return open.find((incident) => !isApart(incident) && incident.services.some((name) => keys.has(serviceKey(name))))?.id;
}
