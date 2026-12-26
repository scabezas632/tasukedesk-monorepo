import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';
import { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { Visibility } from '../domain/visibility.js';
import type { BulletinWidget, WidgetDirectory } from './ports/widget.directory.js';
import type { ServiceCatalogPolicy } from './service-catalog.policy.js';

export interface ServiceCatalogDeps {
  readonly catalogs: ServiceCatalogRepository;
  readonly bulletins: Pick<BulletinRepository, 'names'>;
  readonly widgets: WidgetDirectory;
  readonly policy: ServiceCatalogPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

/** Ids arrive as text: any spelling finds its entry, and a value that is not an id is no entry. */
const idOf = (raw: string): string => canonicalUuid(raw) ?? raw;
const groupIdOf = (raw: string | null | undefined): string | null => (raw === undefined || raw === null ? null : idOf(raw));

type Refusal = ServiceCatalogNotAllowedError | ConcurrencyError;

/**
 * ADR-0173 §9: the administrator of the organization changes the catalog. Policy first, store second; the catalog is loaded (or opened), decides, and is saved under its
 * version only when it changed.
 */
async function change<T, E>(
  deps: ServiceCatalogDeps,
  { actor, correlationId }: Command,
  decide: (catalog: ServiceCatalog, widgets: readonly BulletinWidget[], ctx: DomainContext) => Result<T, E> | Promise<Result<T, E>>,
): Promise<Result<T, E | Refusal>> {
  const allowed = deps.policy.mayDefine(actor);
  if (allowed.isErr()) return allowed;
  const ctx = deps.contexts.create({ actor, correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<T, E | ConcurrencyError>> => {
    const found = await deps.catalogs.findByTenant(actor.tenantId);
    const catalog = found.isSome() ? found.unwrap() : ServiceCatalog.open(actor.tenantId);
    const decided = await decide(catalog, await deps.widgets.widgets(), ctx);
    if (decided.isErr() || !catalog.hasChanges) return decided;
    const saved = await deps.catalogs.save(catalog);
    return saved.isErr() ? saved : decided;
  });
}

export class CreateComponentGroup {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly name: string; readonly visibility?: Visibility | undefined }) {
    return change(this.deps, command, (catalog, widgets, ctx) => {
      const created = catalog.createGroup({ name: command.name, visibility: command.visibility }, widgets, ctx);
      return created.isErr() ? created : Ok({ groupId: created.unwrap() });
    });
  }
}

export class UpdateComponentGroup {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly groupId: string; readonly name: string; readonly visibility: Visibility }) {
    return change(this.deps, command, (catalog, widgets, ctx) => catalog.updateGroup(idOf(command.groupId), { name: command.name, visibility: command.visibility }, widgets, ctx));
  }
}

export class DeleteComponentGroup {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly groupId: string }) {
    return change(this.deps, command, (catalog, _, ctx) => catalog.deleteGroup(idOf(command.groupId), ctx));
  }
}

export class ReorderComponentGroups {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly groupIds: readonly string[] }) {
    return change(this.deps, command, (catalog) => catalog.reorderGroups(command.groupIds.map(idOf)));
  }
}

interface ComponentCommand extends Command {
  readonly name: string;
  readonly description?: string | undefined;
  readonly visibility?: Visibility | undefined;
}

export class CreateServiceComponent {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: ComponentCommand & { readonly groupId?: string | null | undefined }) {
    const { name, description, visibility } = command;
    return change(this.deps, command, (catalog, widgets, ctx) => {
      const created = catalog.createComponent({ name, description, visibility, groupId: groupIdOf(command.groupId) }, widgets, ctx);
      return created.isErr() ? created : Ok({ componentId: created.unwrap() });
    });
  }
}

export class UpdateServiceComponent {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: ComponentCommand & { readonly componentId: string; readonly groupId: string | null }) {
    const { name, description, visibility } = command;
    return change(this.deps, command, (catalog, widgets, ctx) => catalog.updateComponent(idOf(command.componentId), { name, description, visibility, groupId: groupIdOf(command.groupId) }, widgets, ctx));
  }
}

export class DeleteServiceComponent {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly componentId: string }) {
    return change(this.deps, command, async (catalog, _, ctx) => {
      const id = idOf(command.componentId);
      return catalog.deleteComponent(id, catalog.isActive(id) && (await this.deps.bulletins.names(id)), ctx);
    });
  }
}

export class ReorderServiceComponents {
  constructor(private readonly deps: ServiceCatalogDeps) {}

  execute(command: Command & { readonly groupId: string | null; readonly componentIds: readonly string[] }) {
    return change(this.deps, command, (catalog) => catalog.reorderComponents(groupIdOf(command.groupId), command.componentIds.map(idOf)));
  }
}
