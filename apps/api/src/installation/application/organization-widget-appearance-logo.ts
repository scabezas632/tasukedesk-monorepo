import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { WidgetLogoImage, WidgetLogoRefusal } from '../../products/application/ports/widget-logos.js';
import { changeWidgetLogo, withLogo } from '../../products/application/widget-logo-change.js';
import type { WidgetLogoChangeDeps } from '../../products/application/widget-logo-change.js';
import { WidgetLogoNotFoundError } from '../../products/domain/product.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { WidgetPalette } from '../../shared/kernel/widget-appearance.js';
import type { ConfigureOrganizationWidgetAppearance, ConfigureOrganizationWidgetAppearanceError, OrganizationWidgetAppearanceView } from './organization-widget-appearance.js';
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
export class ChangeOrganizationWidgetLogo {
  constructor(private readonly deps: WidgetLogoChangeDeps & { readonly configure: ConfigureOrganizationWidgetAppearance }) {}

  async execute(command: ChangeOrganizationWidgetLogoCommand): Promise<Result<OrganizationWidgetAppearanceView, ChangeOrganizationWidgetLogoError>> {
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
    private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>,
    private readonly store: WidgetLogoChangeDeps['store'],
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly theme: WidgetPalette }): Promise<Result<WidgetLogoImage, InsufficientRoleError | WidgetLogoNotFoundError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const organization = (await this.settings.widgetAppearance())?.options ?? {};
    const ref = resolveWidgetAppearance({ product: {}, organization }).logo[query.theme];
    if (ref === null) return Err(new WidgetLogoNotFoundError());
    const logo = await this.store.open(query.actor.tenantId, ref);
    return logo.isSome() ? Ok(logo.unwrap()) : Err(new WidgetLogoNotFoundError());
  }
}
