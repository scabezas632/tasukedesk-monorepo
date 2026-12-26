import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';
import type { ServiceComponentSnapshot } from '../domain/service-catalog.js';
import type { Visibility } from '../domain/visibility.js';
import type { BulletinWidget } from './ports/widget.directory.js';
import type { ServiceCatalogDeps } from './service-catalog-administration.js';

export interface ComponentView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface ServiceCatalogView {
  /** In order, each with its components in order. */
  readonly groups: ReadonlyArray<{ readonly id: string; readonly name: string; readonly visibility: Visibility; readonly components: readonly ComponentView[] }>;
  /** Those without a group, each with its own visibility. */
  readonly components: ReadonlyArray<ComponentView & { readonly visibility: Visibility }>;
  /** What a Publicador without a role in Desk reads the widgets from (ADR-0173 §3). */
  readonly widgets: readonly BulletinWidget[];
}

const viewOf = ({ id, name, description }: ServiceComponentSnapshot): ComponentView => ({ id, name, ...(description === null ? {} : { description }) });

/** ADR-0173 §9: the components, their groups and where each is seen, with the widgets of the organization. */
export class GetServiceCatalog {
  constructor(private readonly deps: Pick<ServiceCatalogDeps, 'catalogs' | 'widgets' | 'policy'>) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<ServiceCatalogView, ServiceCatalogNotAllowedError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const [found, widgets] = await Promise.all([this.deps.catalogs.findByTenant(actor.tenantId), this.deps.widgets.widgets()]);
    const { groups, components } = found.isSome() ? found.unwrap().toSnapshot() : { groups: [], components: [] };
    return Ok({
      groups: groups.map(({ id, name, visibility }) => ({ id, name, visibility, components: components.filter((c) => c.groupId === id).map(viewOf) })),
      components: components.flatMap((c) => (c.visibility === null ? [] : [{ ...viewOf(c), visibility: c.visibility }])),
      widgets,
    });
  }
}
