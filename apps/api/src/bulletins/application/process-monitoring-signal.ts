import type { Scheduler, ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { None, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Bulletin } from '../domain/bulletin.js';
import type { NameOfComponent } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import { incidentOf, withFiring, withRecovery } from '../domain/incident-alerts.js';
import { serviceKey } from '../domain/monitored-service.js';
import { firedAgain, firstFired, isSilenced } from '../domain/monitoring-alert.js';
import type { Firing, MonitoringAlert } from '../domain/monitoring-alert.js';
import type { MonitoringSignal, SignalOutcome } from '../domain/monitoring-signal.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import { noteAlert } from './alerted-services.js';
import type { AlertedServices } from './alerted-services.js';
import { planAnnouncing } from './announce-draft.js';
import type { AlertedIncident, AlertedIncidents } from './ports/alerted-incidents.js';
import type { MonitoringAlerts } from './ports/monitoring-alerts.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';
import { planDiscarding } from './recovered-drafts.js';

/** The scheduled task that does what a signal asks for (ADR-0173 §6). */
export const PROCESS_MONITORING_SIGNAL_TASK = 'bulletins.process-monitoring-signal';

/** Of those that the monitoring prepares, apart from the ones of the people. So many without anybody looking at them are a table to complete, or a tool to quiet. */
export const MAX_PREPARED_DRAFTS = 50;

/** The work a signal leaves. The signals of an organization are worked one at a time and in the order they came: what one does depends on what those before it did. */
export const workOf = ({ id, receivedAt }: MonitoringSignal): ScheduleTask => ({
  type: PROCESS_MONITORING_SIGNAL_TASK,
  payload: { signalId: id },
  runAt: receivedAt,
  sequence: { key: PROCESS_MONITORING_SIGNAL_TASK, position: id },
});

export interface ProcessMonitoringSignalDeps {
  readonly signals: Pick<MonitoringSignals, 'find' | 'conclude'>;
  readonly services: AlertedServices;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findToName'>;
  readonly alerts: Pick<MonitoringAlerts, 'latest' | 'keep'>;
  readonly bulletins: Pick<BulletinRepository, 'save' | 'countDrafts'> & Omit<AlertedIncidents, 'alertsOf'>;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** What the services of an alert affect, as the table says now. */
interface Affected {
  readonly componentIds: readonly string[];
  readonly nameOf: NameOfComponent;
}

const did = (what: SignalOutcome['did'], bulletinId: string | null = null, left: number | null = null): SignalOutcome => ({ did: what, bulletinId, left });

/**
 * ADR-0173 §6: «La señal se guarda y se procesa aparte.» What it does and that it did it are one unit of work, so it may be asked for more than once: the second time nothing
 * changes. It prepares drafts and says what happens to their alerts; it never publishes, closes nor writes what a person wrote.
 */
export class ProcessMonitoringSignal {
  constructor(private readonly deps: ProcessMonitoringSignalDeps) {}

  async execute({ tenantId, signalId }: { readonly tenantId: TenantId; readonly signalId: string }): Promise<void> {
    const { contexts, services, signals, unitOfWork } = this.deps;
    const found = await signals.find(signalId);
    if (found.isNone()) return; // too old: nobody worked it in the days that signals are kept
    const { connectionId, content, kind, receivedAt: at, outcome } = found.unwrap();
    if (content === null || outcome !== null) return;
    const ctx = contexts.create({ actor: { type: 'INTEGRATION', tenantId, integration: 'MONITORING', connectionId } });
    const firing: Firing = { connectionId, alert: content.alert, services: content.services, at };
    // Apart, and before: two signals may bring the same service, and a key that is taken would undo the whole unit of work.
    if (kind === 'FIRED') await noteAlert(services, { names: content.services, at, connectionId }, ctx);
    const worked = await unitOfWork.run(async (): Promise<Result<void, never>> => {
      const now = await signals.find(signalId);
      if (now.isSome() && now.unwrap().outcome === null) await signals.conclude(signalId, kind === 'FIRED' ? await this.fired(firing, ctx) : await this.recovered(firing));
      return Ok(undefined);
    });
    worked.unwrap();
  }

  private async fired(firing: Firing, ctx: DomainContext): Promise<SignalOutcome> {
    const { alerts, bulletins } = this.deps;
    const affected = await this.affectedBy(firing.services, ctx.actor.tenantId);
    const last = await alerts.latest(firing.connectionId, firing.alert.hash);
    const incident = await this.incidentOf(last);
    if (last.isSome() && incident.isSome()) {
      const { bulletin } = incident.unwrap();
      const silenced = bulletin.isDiscarded && isSilenced(last.unwrap(), firing.at);
      if (bulletin.takesAlerts || silenced) {
        await this.add(incident.unwrap(), last, firing, affected, ctx);
        return did(silenced ? 'SILENCED' : 'REPEATED', bulletin.id);
      }
    }
    const joined = incidentOf({ componentIds: affected.componentIds, services: firing.services }, await bulletins.openIncidents());
    if (joined !== undefined) {
      await this.add((await bulletins.findAlerted(joined)).unwrap(), None, firing, affected, ctx);
      return did('JOINED', joined);
    }
    if ((await bulletins.countDrafts('MONITORING')) >= MAX_PREPARED_DRAFTS) return did('NO_ROOM');
    const bulletin = Bulletin.prepare({ ...affected, startedAt: firing.at }, ctx);
    (await bulletins.save(bulletin)).unwrap();
    await this.add({ bulletin, alerts: null }, None, firing, affected, ctx);
    return did('DRAFTED', bulletin.id);
  }

  private async recovered({ connectionId, alert, at }: Firing): Promise<SignalOutcome> {
    const last = await this.deps.alerts.latest(connectionId, alert.hash);
    const incident = await this.incidentOf(last);
    if (last.isNone() || incident.isNone()) return did('NOTHING');
    const { bulletin, alerts } = incident.unwrap();
    if (alerts === null || !(bulletin.takesAlerts || bulletin.isDiscarded)) return did('NOTHING'); // it is closed
    const known = last.unwrap().recoveredAt === null ? withRecovery(alerts, at) : alerts;
    if (known !== alerts) {
      await this.deps.bulletins.keepAlerts(bulletin.id, known);
      await this.deps.alerts.keep({ ...last.unwrap(), recoveredAt: at });
      await planDiscarding(this.deps.scheduler, { bulletin, alerts: known });
    }
    if (bulletin.isDiscarded) return did('SILENCED', bulletin.id);
    const suggests = known !== alerts && known.active === 0 && bulletin.isOpen && bulletin.stage !== 'MONITORING';
    return did(suggests ? 'SUGGESTED_MONITORING' : 'RECOVERED', bulletin.id, known.active);
  }

  private incidentOf(alert: Option<MonitoringAlert>): Promise<Option<AlertedIncident>> {
    return alert.isNone() ? Promise.resolve(None) : this.deps.bulletins.findAlerted(alert.unwrap().bulletinId);
  }

  /** `alert`: `None` when it is new to the incident. */
  private async add({ bulletin, alerts }: AlertedIncident, alert: Option<MonitoringAlert>, firing: Firing, { componentIds, nameOf }: Affected, ctx: DomainContext): Promise<void> {
    const before = alert.isNone() ? 'NEW' : alert.unwrap().recoveredAt === null ? 'ACTIVE' : 'RECOVERED';
    // As any other change of it: whoever has it open sees what it says now before they save, publish or discard it.
    if (bulletin.prepareAgain(componentIds, nameOf)) (await this.deps.bulletins.save(bulletin)).unwrap();
    await this.deps.bulletins.keepAlerts(bulletin.id, withFiring(alerts, firing, before));
    await this.deps.alerts.keep(alert.isNone() ? firstFired(firing, bulletin.id, ctx) : firedAgain(alert.unwrap(), firing));
    await planAnnouncing(this.deps.scheduler, { bulletin, alerts }, firing.at);
  }

  /** Of the components that are still offered, in the order the alert names its services. None of them is deleted until this unit of work ends. */
  private async affectedBy(names: readonly string[], tenantId: TenantId): Promise<Affected> {
    const catalog = await this.deps.catalogs.findToName(tenantId);
    const nameOf: NameOfComponent = (id) => (catalog.isSome() && catalog.unwrap().isActive(id) ? catalog.unwrap().describe(id)?.name : undefined);
    const table = new Map((await this.deps.services.findByNames(names)).map((service) => service.toSnapshot()).map(({ name, componentIds }) => [serviceKey(name), componentIds]));
    const componentIds = new Set(names.flatMap((name) => table.get(serviceKey(name)) ?? []));
    return { componentIds: [...componentIds].filter((id) => nameOf(id) !== undefined), nameOf };
  }
}
