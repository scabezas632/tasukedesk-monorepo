import { Bulletin } from '../domain/bulletin.js';
import type { BulletinSnapshot } from '../domain/bulletin.js';
import { fewNames } from '../domain/few-names.js';
import type { FewNames } from '../domain/few-names.js';
import { discardsAt, recoveredSince } from '../domain/incident-alerts.js';
import type { IncidentAlerts } from '../domain/incident-alerts.js';
import { serviceKey } from '../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../domain/monitored-service.repository.js';
import type { ServiceCatalog } from '../domain/service-catalog.js';
import type { AlertedIncidents } from './ports/alerted-incidents.js';
import type { MonitoringAlerts } from './ports/monitoring-alerts.js';
import type { MonitoringConnectionReader } from './ports/monitoring-connection.reader.js';
import { suggestedOf } from './suggested-components.js';
import type { SuggestedComponent } from './suggested-components.js';

/** How many alerts of an incident are shown one by one, the newest: there may be thousands. */
const SHOWN_ALERTS = 100;

export interface AlertReadingDeps {
  readonly alerted: Pick<AlertedIncidents, 'alertsOf'>;
  readonly alerts: Pick<MonitoringAlerts, 'of' | 'activeServices'>;
  readonly services: Pick<MonitoredServiceRepository, 'findByNames'>;
  readonly connections: Pick<MonitoringConnectionReader, 'namesOf'>;
}

interface KnownAlerts {
  /** The connections they came by, by their name. */
  readonly sources: readonly string[];
  readonly total: number;
  readonly active: number;
  readonly firstFiredAt: Date;
  /** Since when none of them is active; `null` while one is. */
  readonly recoveredAt: Date | null;
  /** When the draft is discarded by itself; `null` while one is active, and of any other bulletin. */
  readonly discardsAt: Date | null;
}

export interface BulletinAlertsRow extends KnownAlerts {
  readonly services: FewNames;
}

export interface BulletinAlertsView extends KnownAlerts {
  /** In the order they came, each since the first alert that named it. */
  readonly services: ReadonlyArray<{
    /** The one it has in the table of the organization; `null`: it is not there any more. */
    readonly id: string | null;
    readonly name: string;
    /** What a customer notices when it fails, of what is still offered. */
    readonly componentIds: readonly string[];
    readonly since: Date;
  }>;
  /** What its active alerts bring that it does not name; none of what is over. */
  readonly suggestions: readonly SuggestedComponent[];
  /** The newest first, up to `SHOWN_ALERTS`. */
  readonly latest: ReadonlyArray<{
    readonly id: string;
    readonly source: string | null;
    /** The one its tool gave it, cut. */
    readonly identifier: string;
    readonly services: FewNames;
    readonly firstFiredAt: Date;
    readonly lastFiredAt: Date;
    readonly times: number;
    readonly recoveredAt: Date | null;
  }>;
}

/** What the monitoring said of some bulletins (ADR-0173 §6), with the names of its connections. For the team only: nothing that a customer reads is made of it. */
export class BulletinAlerts {
  private constructor(
    private readonly known: ReadonlyMap<string, IncidentAlerts>,
    private readonly names: ReadonlyMap<string, string>,
  ) {}

  static async of({ alerted, connections }: AlertReadingDeps, bulletinIds: readonly string[]): Promise<BulletinAlerts> {
    const known = await alerted.alertsOf(bulletinIds);
    const connectionIds = new Set([...known.values()].flatMap((alerts) => alerts.connectionIds));
    return new BulletinAlerts(known, await connections.namesOf([...connectionIds]));
  }

  row(bulletin: BulletinSnapshot): BulletinAlertsRow | null {
    const alerts = this.known.get(bulletin.id);
    return alerts === undefined ? null : { ...this.common(bulletin, alerts), services: fewNames(alerts.services.map(({ name }) => name)) };
  }

  async view(bulletin: BulletinSnapshot, catalog: ServiceCatalog, deps: AlertReadingDeps): Promise<BulletinAlertsView | null> {
    const alerts = this.known.get(bulletin.id);
    if (alerts === undefined) return null;
    const [latest, known] = await Promise.all([deps.alerts.of(bulletin.id, SHOWN_ALERTS), deps.services.findByNames(alerts.services.map(({ name }) => name))]);
    const table = known.map((service) => service.toSnapshot());
    const inTable = new Map(table.map(({ id, name, componentIds }) => [serviceKey(name), { id, componentIds }]));
    const isOffered = (componentId: string): boolean => catalog.isActive(componentId);
    return {
      ...this.common(bulletin, alerts),
      services: alerts.services.map(({ name, since }) => {
        const { id, componentIds } = inTable.get(serviceKey(name)) ?? { id: null, componentIds: [] };
        return { id, name, componentIds: componentIds.filter(isOffered), since };
      }),
      suggestions: await suggestedOf({ bulletin: Bulletin.fromSnapshot(bulletin), alerts }, table, isOffered, deps.alerts),
      latest: latest.map(({ id, connectionId, alert, services, firstFiredAt, lastFiredAt, times, recoveredAt }) => ({
        ...{ id, source: this.names.get(connectionId) ?? null, identifier: alert.shown, services: fewNames(services) },
        ...{ firstFiredAt, lastFiredAt, times, recoveredAt },
      })),
    };
  }

  private common(bulletin: BulletinSnapshot, alerts: IncidentAlerts): KnownAlerts {
    const { total, active, firstFiredAt } = alerts;
    const sources = [...new Set(alerts.connectionIds.flatMap((id) => this.names.get(id) ?? []))];
    return { sources, total, active, firstFiredAt, recoveredAt: recoveredSince(alerts), discardsAt: Bulletin.fromSnapshot(bulletin).discardsItself ? discardsAt(alerts) : null };
  }
}
