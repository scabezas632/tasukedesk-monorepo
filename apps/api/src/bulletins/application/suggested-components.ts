import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { BulletinNotFoundError } from '../domain/bulletin.errors.js';
import type { BulletinNotAllowedError } from '../domain/bulletin.errors.js';
import type { Bulletin } from '../domain/bulletin.js';
import { fewNames } from '../domain/few-names.js';
import type { FewNames } from '../domain/few-names.js';
import { withIgnored } from '../domain/incident-alerts.js';
import type { AlertedService, IncidentAlerts } from '../domain/incident-alerts.js';
import { broughtBy } from '../domain/monitored-service.js';
import type { MonitoredServiceSnapshot } from '../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../domain/monitored-service.repository.js';
import { ServiceComponentNotFoundError } from '../domain/service-catalog.errors.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { BulletinPolicy } from './bulletin.policy.js';
import type { AlertedIncident, AlertedIncidents } from './ports/alerted-incidents.js';
import type { MonitoringAlerts } from './ports/monitoring-alerts.js';

/** ADR-0173 §6: «Se suma al más reciente; sugiere componentes si trae otros.» One that the active alerts of an incident bring and it does not name, for a person to add it or not. */
export interface SuggestedComponent {
  readonly componentId: string;
  /** The ones that bring it. */
  readonly services: FewNames;
  /** Since the first of the active alerts that name them. */
  readonly since: Date;
}

/** `table`: what is said of the services of its alerts. The active ones are only asked for when there is something to suggest. */
export async function suggestedOf(
  { bulletin, alerts }: AlertedIncident & { readonly alerts: IncidentAlerts },
  table: readonly MonitoredServiceSnapshot[],
  isOffered: (componentId: string) => boolean,
  known: Pick<MonitoringAlerts, 'activeServices'>,
): Promise<readonly SuggestedComponent[]> {
  const settled = new Set([...bulletin.componentIds, ...alerts.ignored]);
  const others = (services: readonly AlertedService[]) => [...broughtBy(services.map(({ name }) => name), table)].filter(([id]) => !settled.has(id) && isOffered(id));
  if (!bulletin.takesAlerts || others(alerts.services).length === 0) return [];
  const active = await known.activeServices(bulletin.id);
  return others(active).map(([componentId, names]) => ({ componentId, services: fewNames(names), since: (active.find(({ name }) => names.includes(name)) as AlertedService).since }));
}

export interface SuggestionDeps {
  readonly alerted: Pick<AlertedIncidents, 'findAlerted' | 'alertsOf' | 'keepAlerts'>;
  readonly alerts: Pick<MonitoringAlerts, 'activeServices'>;
  readonly services: Pick<MonitoredServiceRepository, 'findByNames'>;
  readonly policy: BulletinPolicy;
  readonly unitOfWork: UnitOfWork;
}

async function broughtNow({ services }: Pick<SuggestionDeps, 'services'>, alerted: readonly AlertedService[]): Promise<ReadonlyMap<string, readonly string[]>> {
  const names = alerted.map(({ name }) => name);
  return broughtBy(names, (await services.findByNames(names)).map((service) => service.toSnapshot()));
}

/**
 * Whoever takes a component out of an incident while an active alert brings it says that it is not part of it, so nobody is asked about it again. Of one that recovered they say
 * nothing: it may fail again. In the unit of work that saves the incident, whose components were `before`.
 */
export async function ignoreTakenOut(deps: Omit<SuggestionDeps, 'policy' | 'unitOfWork'>, before: readonly string[], { id, componentIds }: Bulletin): Promise<void> {
  const takenOut = before.filter((componentId) => !componentIds.includes(componentId));
  const alerts = takenOut.length === 0 ? undefined : (await deps.alerted.alertsOf([id])).get(id);
  if (alerts === undefined) return;
  const brought = await broughtNow(deps, await deps.alerts.activeServices(id));
  const ignored = takenOut.filter((componentId) => brought.has(componentId));
  if (ignored.length > 0) await deps.alerted.keepAlerts(id, withIgnored(alerts, ignored));
}

type Refusal = BulletinNotAllowedError | BulletinNotFoundError | ServiceComponentNotFoundError;

/**
 * Somebody says that a suggested component is not part of an incident. What it says stays as it was, so it moves no version and is no event; asked again, nothing changes. Nor does it
 * for one that the incident names, or that none of its alerts brings any more.
 */
export class IgnoreSuggestedComponent {
  constructor(private readonly deps: SuggestionDeps & { readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'> }) {}

  async execute({ actor, bulletinId, componentId }: { readonly actor: ActorRef; readonly bulletinId: string; readonly componentId: string }): Promise<Result<void, Refusal>> {
    const { alerted, catalogs, policy, unitOfWork } = this.deps;
    const allowed = policy.mayDraft(actor);
    if (allowed.isErr()) return allowed;
    const [id, ignored] = [canonicalUuid(bulletinId), canonicalUuid(componentId)];
    if (id === undefined) return Err(new BulletinNotFoundError());
    return unitOfWork.run(async (): Promise<Result<void, Refusal>> => {
      const found = await alerted.findAlerted(id);
      if (found.isNone()) return Err(new BulletinNotFoundError());
      const { bulletin, alerts } = found.unwrap();
      const may = bulletin.isOpen ? policy.mayPublish(actor) : allowed;
      if (may.isErr()) return may;
      const catalog = await catalogs.findByTenant(actor.tenantId);
      if (ignored === undefined || catalog.isNone() || catalog.unwrap().describe(ignored) === undefined) return Err(new ServiceComponentNotFoundError());
      if (alerts === null || !bulletin.takesAlerts || [...bulletin.componentIds, ...alerts.ignored].includes(ignored)) return Ok(undefined);
      if ((await broughtNow(this.deps, alerts.services)).has(ignored)) await alerted.keepAlerts(id, withIgnored(alerts, [ignored]));
      return Ok(undefined);
    });
  }
}
