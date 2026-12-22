import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { WidgetLogoImage, WidgetLogoRefusal } from '../../products/application/ports/widget-logos.js';
import { changeWidgetLogo, withLogo } from '../../products/application/widget-logo-change.js';
import type { SavedWidgetLogo, WidgetLogoChangeDeps } from '../../products/application/widget-logo-change.js';
import { WidgetLogoNotFoundError } from '../../products/domain/product.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, WidgetPalette } from '../../shared/kernel/widget-appearance.js';
import type { ConfigureOrganizationWidgetAppearanceError, OrganizationWidgetAppearanceView } from './organization-widget-appearance.js';
import type { WidgetAppearanceSettings } from './ports/widget-appearance-settings.js';

export interface ChangeOrganizationWidgetLogoCommand {
  readonly actor: ActorRef;
  readonly theme: WidgetPalette;
  /** The uploaded bytes (an empty array when the request had no file), or `null` to remove the organization's logo of that theme. */
  readonly bytes: Uint8Array | null;
  readonly correlationId?: string;
}

export type ChangeOrganizationWidgetLogoError = ConfigureOrganizationWidgetAppearanceError | WidgetLogoRefusal;

/**
 * ADR-0107 §21, §22: the TENANT_ADMIN uploads the organization's logo for one theme, which every product without its own inherits, or removes it. The role first,
 * so nobody else's upload is decoded or stored; then the upload is checked and stored, and the organization is saved through
 * `ConfigureOrganizationWidgetAppearance` (revision bump, audit event). Answers the same view as its GET.
 */
export class ChangeOrganizationWidgetLogo<V = OrganizationWidgetAppearanceView> {
  constructor(
    private readonly deps: WidgetLogoChangeDeps & {
      /** The save of the level whose logo changes: the widget's here, the brand's in `ChangeOrganizationBrandLogo`. */
      readonly configure: {
        apply(
          command: { readonly actor: ActorRef; readonly correlationId?: string },
          next: (current: BrandOptions) => unknown,
        ): Promise<Result<SavedWidgetLogo<V>, ConfigureOrganizationWidgetAppearanceError>>;
      };
    },
  ) {}

  async execute(command: ChangeOrganizationWidgetLogoCommand): Promise<Result<V, ChangeOrganizationWidgetLogoError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return changeWidgetLogo(this.deps, { tenantId: actor.tenantId, theme: command.theme, bytes: command.bytes }, (ref) =>
      this.deps.configure.apply({ actor, ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }) }, (current) => withLogo(current, command.theme, ref)),
    );
  }
}

/**
 * ADR-0107 §21, §22: the organization's logo in one theme (a missing dark one is the light one), for the preview of its «Apariencia del widget» page, which has no
 * product to build a public address from. The TENANT_ADMIN only; no logo is a 404 `WIDGET_LOGO_NOT_FOUND`.
 */
export class GetOrganizationWidgetLogo {
  constructor(
    protected readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance' | 'brand' | 'publicPages'>,
    private readonly store: WidgetLogoChangeDeps['store'],
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly theme: WidgetPalette }): Promise<Result<WidgetLogoImage, InsufficientRoleError | WidgetLogoNotFoundError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ref = (await this.logos())[query.theme];
    if (ref === null) return Err(new WidgetLogoNotFoundError());
    const logo = await this.store.open(query.actor.tenantId, ref);
    return logo.isSome() ? Ok(logo.unwrap()) : Err(new WidgetLogoNotFoundError());
  }
  /** What the widget of the organization shows: its own logos over its brand's. */
  protected async logos(): Promise<ResolvedBrand['logo']> {
    const organization = (await this.settings.widgetAppearance())?.options ?? {};
    const organizationBrand = (await this.settings.brand())?.options ?? {};
    return resolveWidgetAppearance({ product: {}, organization, organizationBrand }).logo;
  }
}
