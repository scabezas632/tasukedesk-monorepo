import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { stateOf, worstState } from '../domain/component-state.js';
import type { ComponentState } from '../domain/component-state.js';
import type { ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';
import type { ServiceComponentSnapshot } from '../domain/service-catalog.js';
import type { Visibility } from '../domain/visibility.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import type { BulletinWidget } from './ports/widget.directory.js';
import type { ServiceCatalogDeps } from './service-catalog-administration.js';
import type { ServiceCatalogPolicy } from './service-catalog.policy.js';

export interface ComponentView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** From the open published bulletins that name it. */
  readonly state: ComponentState;
}

export interface ServiceCatalogView {
  /** In order, each with the worst state of its components, in order too. The archived ones are not here. */
  readonly groups: ReadonlyArray<{ readonly id: string; readonly name: string; readonly visibility: Visibility; readonly state: ComponentState; readonly components: readonly ComponentView[] }>;
  /** Those without a group, each with its own visibility. */
  readonly components: ReadonlyArray<ComponentView & { readonly visibility: Visibility }>;
  /** What a Publicador without a role in Desk reads the widgets from (ADR-0173 §3). */
  readonly widgets: readonly BulletinWidget[];
}

/** ADR-0173 §9: the components, their groups and where each is seen, with the widgets of the organization. */
export class GetServiceCatalog {
  constructor(private readonly deps: Pick<ServiceCatalogDeps, 'catalogs' | 'widgets'> & { readonly policy: Pick<ServiceCatalogPolicy, 'mayRead'>; readonly reader: Pick<BulletinReader, 'open'> }) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<ServiceCatalogView, ServiceCatalogNotAllowedError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const [found, widgets, open] = await Promise.all([this.deps.catalogs.findByTenant(actor.tenantId), this.deps.widgets.widgets(), this.deps.reader.open()]);
    const catalog = found.isSome() ? found.unwrap().toSnapshot() : { groups: [], components: [] };
    const components = catalog.components.filter((c) => !c.archived);
    const viewOf = ({ id, name, description }: ServiceComponentSnapshot): ComponentView => ({ id, name, ...(description === null ? {} : { description }), state: stateOf(id, open) });
    return Ok({
      groups: catalog.groups
        .filter((g) => !g.archived)
        .map(({ id, name, visibility }) => {
          const own = components.filter((c) => c.groupId === id).map(viewOf);
          return { id, name, visibility, state: worstState(own.map((c) => c.state)), components: own };
        }),
      components: components.flatMap((c) => (c.visibility === null ? [] : [{ ...viewOf(c), visibility: c.visibility }])),
      widgets,
    });
  }
}
