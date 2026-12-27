import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MAX_MONITORED_SERVICES, MonitoredService, serviceKey } from '../domain/monitored-service.js';
import type { KnownComponent } from '../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../domain/monitored-service.repository.js';
import type { MonitoringTool } from '../domain/monitoring-connection.js';
import { MonitoredServiceLimitReachedError, MonitoredServiceNotFoundError } from '../domain/monitoring.errors.js';
import type { InvalidMonitoredServiceDataError, MonitoringNotAllowedError } from '../domain/monitoring.errors.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { MonitoringPolicy } from './monitoring.policy.js';
import type { MonitoredServiceReader } from './ports/monitored-service.reader.js';
import type { MonitoringConnectionReader } from './ports/monitoring-connection.reader.js';

export interface MonitoredServiceDeps {
  readonly services: MonitoredServiceRepository;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly policy: MonitoringPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export interface MonitoredServiceReadingDeps {
  readonly table: MonitoredServiceReader;
  readonly reader: Pick<MonitoringConnectionReader, 'list'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly policy: MonitoringPolicy;
}

export interface MonitoredServiceView {
  readonly id: string;
  readonly name: string;
  /** Those that are still there, as the catalog calls them. Empty: nobody said yet what a customer notices when it fails. */
  readonly components: ReadonlyArray<{ readonly id: string; readonly name: string; readonly groupName: string | null }>;
  /** When an alert last named it; `null` when none did. */
  readonly lastAlertAt: Date | null;
  /** The connection that alert came by; `null` too when it is no longer listed. */
  readonly lastAlertBy: { readonly id: string; readonly name: string; readonly tool: MonitoringTool } | null;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

/** Ids arrive as text: any spelling finds its component, and a value that is not an id is none. */
const idsOf = (raw: readonly string[]): string[] => raw.map((id) => canonicalUuid(id) ?? id);

async function knownComponents(catalogs: MonitoredServiceDeps['catalogs'], tenantId: string): Promise<KnownComponent> {
  const catalog = await catalogs.findByTenant(tenantId);
  return (componentId) => catalog.isSome() && catalog.unwrap().isActive(componentId);
}

/** ADR-0173 §7: the table of the organization, which says what a customer notices when each service fails, for who publishes. */
export class ListMonitoredServices {
  constructor(private readonly deps: MonitoredServiceReadingDeps) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<readonly MonitoredServiceView[], MonitoringNotAllowedError>> {
    const { catalogs, policy, reader, table } = this.deps;
    const allowed = policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const [rows, catalog, listed] = await Promise.all([table.list(), catalogs.findByTenant(actor.tenantId), reader.list()]);
    const connections = new Map(listed.map(({ id, name, tool }) => [id, { id, name, tool }]));
    const describe = (id: string): MonitoredServiceView['components'] => {
      const component = catalog.isSome() ? catalog.unwrap().describe(id) : undefined;
      return component === undefined || component.archived ? [] : [{ id, name: component.name, groupName: component.groupName }];
    };
    return Ok(
      rows.map(({ id, name, componentIds, lastAlert }) => ({
        id,
        name,
        components: componentIds.flatMap(describe),
        lastAlertAt: lastAlert?.at ?? null,
        lastAlertBy: lastAlert === null ? null : (connections.get(lastAlert.connectionId) ?? null),
      })),
    );
  }
}

export type AddMonitoredServicesError = MonitoringNotAllowedError | InvalidMonitoredServiceDataError | MonitoredServiceLimitReachedError | ConcurrencyError;

/** Several at once, all with the same components, so that their first alert already says what fails. One that is in the table keeps the components it has and gets these too. */
export class AddMonitoredServices {
  constructor(private readonly deps: MonitoredServiceDeps) {}

  async execute({ actor, correlationId, names, componentIds }: Command & { readonly names: readonly string[]; readonly componentIds: readonly string[] }): Promise<Result<void, AddMonitoredServicesError>> {
    const { catalogs, contexts, policy, services, unitOfWork } = this.deps;
    const allowed = policy.mayAssign(actor);
    if (allowed.isErr()) return allowed;
    const ctx = contexts.create({ actor, correlationId });
    const ids = idsOf(componentIds);
    return unitOfWork.run(async (): Promise<Result<void, AddMonitoredServicesError>> => {
      const known = await knownComponents(catalogs, actor.tenantId);
      const wanted = new Map<string, MonitoredService>();
      for (const name of names) {
        const added = MonitoredService.add({ name, componentIds: ids }, known, ctx);
        if (added.isErr()) return added;
        const key = serviceKey(added.unwrap().toSnapshot().name);
        if (!wanted.has(key)) wanted.set(key, added.unwrap());
      }
      const existing = await services.findByNames([...wanted.keys()]);
      for (const service of existing) {
        const assigned = service.assignMore(ids, known, ctx);
        if (assigned.isErr()) return assigned;
        wanted.delete(serviceKey(service.toSnapshot().name));
      }
      if (wanted.size > 0 && (await services.count()) + wanted.size > MAX_MONITORED_SERVICES) return Err(new MonitoredServiceLimitReachedError(MAX_MONITORED_SERVICES));
      for (const service of [...existing.filter((one) => one.hasChanges), ...wanted.values()]) {
        const saved = await services.save(service);
        if (saved.isErr()) return saved;
      }
      return Ok(undefined);
    });
  }
}

type Refusal = MonitoringNotAllowedError | MonitoredServiceNotFoundError | ConcurrencyError;
type ServiceCommand = Command & { readonly serviceId: string };

/** Policy first, store second: the service is loaded, changes, and is saved under its version only when it did. */
async function change<E>(
  deps: MonitoredServiceDeps,
  { actor, correlationId, serviceId }: ServiceCommand,
  decide: (service: MonitoredService, ctx: DomainContext) => Promise<Result<void, E>>,
): Promise<Result<void, E | Refusal>> {
  const allowed = deps.policy.mayAssign(actor);
  if (allowed.isErr()) return allowed;
  const id = canonicalUuid(serviceId);
  if (id === undefined) return Err(new MonitoredServiceNotFoundError());
  const ctx = deps.contexts.create({ actor, correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<void, E | Refusal>> => {
    const found = await deps.services.findById(id);
    if (found.isNone()) return Err(new MonitoredServiceNotFoundError());
    const service = found.unwrap();
    const decided = await decide(service, ctx);
    return decided.isErr() || !service.hasChanges ? decided : deps.services.save(service);
  });
}

/** Its components from now on; none leaves it waiting for somebody to say which one it is. */
export class AssignMonitoredService {
  constructor(private readonly deps: MonitoredServiceDeps) {}

  execute(command: ServiceCommand & { readonly componentIds: readonly string[] }): Promise<Result<void, Refusal | InvalidMonitoredServiceDataError>> {
    return change(this.deps, command, async (service, ctx) => service.assign(idsOf(command.componentIds), await knownComponents(this.deps.catalogs, command.actor.tenantId), ctx));
  }
}

/** Out of the table. The next alert that names it brings it back, without a component. */
export class RemoveMonitoredService {
  constructor(private readonly deps: MonitoredServiceDeps) {}

  execute(command: ServiceCommand): Promise<Result<void, Refusal>> {
    return change(this.deps, command, (service, ctx) => Promise.resolve(Ok(service.remove(ctx))));
  }
}
