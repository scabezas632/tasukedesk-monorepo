import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { BulletinNotFoundError, InvalidBulletinDataError } from '../domain/bulletin.errors.js';
import type { BulletinClosedError, BulletinDiscardedError, BulletinNotAllowedError, BulletinPublishedError } from '../domain/bulletin.errors.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import { joinedAlerts } from '../domain/incident-alerts.js';
import type { MonitoredServiceRepository } from '../domain/monitored-service.repository.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { BulletinPolicy } from './bulletin.policy.js';
import type { AlertedIncident, AlertedIncidents } from './ports/alerted-incidents.js';
import type { MonitoringAlerts } from './ports/monitoring-alerts.js';
import { planDiscarding } from './recovered-drafts.js';

export interface JoinDraftsDeps {
  readonly bulletins: Pick<BulletinRepository, 'save'>;
  readonly alerted: Pick<AlertedIncidents, 'findAlerted' | 'keepAlerts'>;
  readonly alerts: Pick<MonitoringAlerts, 'move'>;
  readonly services: Pick<MonitoredServiceRepository, 'findByNames'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findToName'>;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly policy: BulletinPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface JoinDraftsCommand {
  readonly actor: ActorRef;
  readonly correlationId?: string;
  /** The one that stays: a draft, or an incident that the customers see. */
  readonly bulletinId: string;
  /** Those that become part of it, each as the caller read it. Of the one that stays no version is asked: nothing that somebody wrote in it is lost. */
  readonly drafts: ReadonlyArray<{ readonly id: string; readonly version: number }>;
}

type Refusal = BulletinNotAllowedError | BulletinNotFoundError | InvalidBulletinDataError | BulletinPublishedError | BulletinClosedError | BulletinDiscardedError | ConcurrencyError;

/**
 * ADR-0173 §6: «Varios borradores se pueden juntar a mano en uno, o sumar a un incidente publicado.» Their alerts are of the one that stays from now on: the next signal of any of them
 * goes there. No customer sees it and nobody is told: whoever does it is looking at them.
 */
export class JoinDrafts {
  constructor(private readonly deps: JoinDraftsDeps) {}

  async execute({ actor, correlationId, bulletinId, drafts }: JoinDraftsCommand): Promise<Result<void, Refusal>> {
    const { alerted, alerts, bulletins, catalogs, contexts, policy, scheduler, services, unitOfWork } = this.deps;
    const allowed = policy.mayDraft(actor);
    if (allowed.isErr()) return allowed;
    const spelled = [bulletinId, ...drafts.map(({ id }) => id)].map((id) => canonicalUuid(id) ?? id);
    if (drafts.length === 0 || new Set(spelled).size < spelled.length) return Err(new InvalidBulletinDataError('drafts'));
    const ctx = contexts.create({ actor, correlationId });
    return unitOfWork.run(async (): Promise<Result<void, Refusal>> => {
      const catalog = await catalogs.findToName(actor.tenantId); // before anything else, as an alert that fires does: one waits for the other
      const found = await this.find(bulletinId);
      if (found.isErr()) return found;
      const { bulletin: stays, alerts: known } = found.unwrap();
      const may = stays.isOpen ? policy.mayPublish(actor) : allowed;
      if (may.isErr()) return may;
      const gone: AlertedIncident[] = [];
      for (const { id, version } of drafts) {
        const read = await this.find(id);
        if (read.isErr()) return read;
        const { bulletin } = read.unwrap();
        if (bulletin.version !== version) return Err(new ConcurrencyError('Bulletin', bulletin.id));
        const joined = bulletin.joinInto(stays.id, ctx);
        if (joined.isErr()) return joined;
        gone.push(read.unwrap());
      }
      const taken = stays.takeIn(gone.map(({ bulletin }) => bulletin), (id) => (catalog.isSome() && catalog.unwrap().isActive(id) ? catalog.unwrap().describe(id)?.name : undefined));
      if (taken.isErr()) return taken;
      for (const { bulletin, alerts: its } of gone) {
        const saved = await bulletins.save(bulletin);
        if (saved.isErr()) return saved;
        if (its !== null) await alerted.keepAlerts(bulletin.id, null);
      }
      if (stays.isDraft) {
        const saved = await bulletins.save(stays);
        if (saved.isErr()) return saved;
      }
      const table = await services.findByNames(gone.flatMap(({ alerts: its }) => its?.services.map(({ name }) => name) ?? []));
      const part = ({ bulletin, alerts: its }: AlertedIncident) => ({ componentIds: bulletin.componentIds, alerts: its });
      const all = joinedAlerts(part({ bulletin: stays, alerts: known }), gone.map(part), table.map((service) => service.toSnapshot()));
      if (all === null) return Ok(undefined);
      await alerts.move(gone.map(({ bulletin }) => bulletin.id), stays.id);
      await alerted.keepAlerts(stays.id, all);
      await planDiscarding(scheduler, { bulletin: stays, alerts: all });
      return Ok(undefined);
    });
  }

  private async find(bulletinId: string): Promise<Result<AlertedIncident, BulletinNotFoundError>> {
    const id = canonicalUuid(bulletinId);
    const found = id === undefined ? undefined : await this.deps.alerted.findAlerted(id);
    return found === undefined || found.isNone() ? Err(new BulletinNotFoundError()) : Ok(found.unwrap());
  }
}
