import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { WidgetPalette } from '../../shared/kernel/widget-appearance.js';
import { WidgetLogoNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductGroupNotFoundError } from '../domain/product-group.errors.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import { loadGroup } from './product-group-administration.js';
import type { ProductGroupAdministrationPolicy } from './product-group-administration.js';
import type {
  ConfigureProductGroupWidgetAppearance,
  ConfigureProductGroupWidgetAppearanceError,
  GetProductGroupWidgetAppearance,
  ProductGroupWidgetAppearanceView,
} from './product-group-widget-appearance.js';
import type { WidgetLogoImage, WidgetLogoRefusal, WidgetLogoStore } from './ports/widget-logos.js';
import { changeWidgetLogo, withLogo } from './widget-logo-change.js';
import type { WidgetLogoChangeDeps } from './widget-logo-change.js';

export interface ChangeProductGroupWidgetLogoCommand {
  readonly actor: ActorRef;
  readonly groupId: string;
  readonly theme: WidgetPalette;
  /** The uploaded bytes (an empty array when the request had no file), or `null` to remove the group's own logo of that theme, which then inherits again. */
  readonly bytes: Uint8Array | null;
  readonly correlationId?: string;
}

export type ChangeProductGroupWidgetLogoError = ConfigureProductGroupWidgetAppearanceError | WidgetLogoRefusal;

/**
 * ADR-0116 §5 with ADR-0107 §21: the TENANT_ADMIN uploads the group's own logo for one theme, or removes it (the theme then inherits the organization's, and a missing
 * dark logo is the light one), exactly as a product's. Policy and the group first, so nobody else's upload is ever decoded or stored; then the shared logo flow stores
 * it and saves the group through `ConfigureProductGroupWidgetAppearance` (contrast, revision bump, event with ids only). Answers the same view as its GET.
 */
export class ChangeProductGroupWidgetLogo {
  constructor(
    private readonly deps: WidgetLogoChangeDeps & {
      readonly groups: ProductGroupRepository;
      readonly policy: ProductGroupAdministrationPolicy;
      readonly configure: ConfigureProductGroupWidgetAppearance;
    },
  ) {}

  async execute(command: ChangeProductGroupWidgetLogoCommand): Promise<Result<ProductGroupWidgetAppearanceView, ChangeProductGroupWidgetLogoError>> {
    const allowed = this.deps.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const found = await loadGroup(this.deps.groups, command.groupId);
    if (found.isErr()) return found;
    const { actor, groupId, theme, correlationId } = command;
    return changeWidgetLogo(this.deps, { tenantId: actor.tenantId, theme, bytes: command.bytes }, (ref) =>
      this.deps.configure.apply({ actor, groupId, ...(correlationId === undefined ? {} : { correlationId }) }, (current) => withLogo(current, theme, ref)),
    );
  }
}

/**
 * The logo a group's widget shows in one theme (its own or the organization's it inherits; dark falls back to light), for the panel's preview. The TENANT_ADMIN only,
 * as every group read; no logo is a 404 `WIDGET_LOGO_NOT_FOUND`.
 */
export class GetProductGroupWidgetLogo {
  constructor(
    private readonly appearance: GetProductGroupWidgetAppearance,
    private readonly store: WidgetLogoStore,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly groupId: string; readonly theme: WidgetPalette }): Promise<Result<WidgetLogoImage, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | WidgetLogoNotFoundError>> {
    const view = await this.appearance.execute(query);
    if (view.isErr()) return view;
    const ref = view.unwrap().resolved.logo[query.theme];
    if (ref === null) return Err(new WidgetLogoNotFoundError());
    const logo = await this.store.open(query.actor.tenantId, ref);
    return logo.isSome() ? Ok(logo.unwrap()) : Err(new WidgetLogoNotFoundError());
  }
}
