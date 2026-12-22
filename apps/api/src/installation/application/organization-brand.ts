import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { keepingLogos } from '../../products/application/widget-logo-change.js';
import type { SavedWidgetLogo } from '../../products/application/widget-logo-change.js';
import { InvalidWidgetAppearanceError } from '../../products/domain/product.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { changedBrandOptions, contrastWarnings, logosOf, parseBrand, resolveBrand } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import { ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo } from './organization-widget-appearance-logo.js';
import { currentBrand, currentOptions, productContrastWarnings } from './organization-widget-appearance.js';
import type { ConfigureOrganizationWidgetAppearanceCommand, ConfigureOrganizationWidgetAppearanceError, ProductContrastWarnings } from './organization-widget-appearance.js';
import type { ProductWidgetAppearances } from './ports/product-widget-appearances.js';
import type { WidgetAppearanceSettings } from './ports/widget-appearance-settings.js';

export const ORGANIZATION_BRAND_CONFIGURED = 'installation.brand-configured';

/**
 * What «Marca» of the organization shows (ADR-0163 §1, §4): its brand (empty while never saved), what it resolves to over the defaults, the pairs of it below their
 * contrast, and every product or group whose widget is left below its contrast. Warnings only: none ever refuses a save (ADR-0119).
 */
export interface OrganizationBrandView {
  readonly options: BrandOptions;
  readonly resolved: ResolvedBrand;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
  readonly productContrastWarnings: readonly ProductContrastWarnings[];
}

async function viewOf(options: BrandOptions, settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>, products: ProductWidgetAppearances): Promise<OrganizationBrandView> {
  const resolved = resolveBrand({ product: {}, organization: options });
  return { options, resolved, contrastWarnings: contrastWarnings(resolved), productContrastWarnings: await productContrastWarnings(products, await currentOptions(settings), options) };
}

/** ADR-0163 §4: the organization's brand, read by its administrator (TENANT_ADMIN). Product administrators read it through their product. */
export class GetOrganizationBrand {
  constructor(
    private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance' | 'brand'>,
    private readonly products: ProductWidgetAppearances,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<OrganizationBrandView, InsufficientRoleError>> {
    if (query.actor.type !== 'AGENT' || !isTenantAdmin(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(await currentBrand(this.settings), this.settings, this.products));
  }
}

/**
 * ADR-0163 §1, §4: the TENANT_ADMIN replaces the organization's brand, which its widget, its public pages and every product inherit option by option. Kept with its
 * instant and author and recorded for the audit trail with the names of the options that changed, in one unit of work with the appearance revision, as a save of the
 * organization's widget is. Options that do not change record nothing. The logos change only through `ChangeOrganizationBrandLogo`.
 */
export class ConfigureOrganizationBrand {
  constructor(
    private readonly settings: WidgetAppearanceSettings,
    private readonly products: ProductWidgetAppearances,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureOrganizationWidgetAppearanceCommand): Promise<Result<OrganizationBrandView, ConfigureOrganizationWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /** The save itself, for this body and for a logo change: `next` builds the new brand from the stored one, read in the unit of work. */
  async apply(
    command: { readonly actor: ActorRef; readonly correlationId?: string },
    next: (current: BrandOptions) => unknown,
  ): Promise<Result<SavedWidgetLogo<OrganizationBrandView>, ConfigureOrganizationWidgetAppearanceError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SavedWidgetLogo<OrganizationBrandView>, ConfigureOrganizationWidgetAppearanceError>> => {
      const previous = await currentBrand(this.settings);
      const parsed = parseBrand(next(previous));
      if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
      const options = parsed.unwrap();
      const named = [...logosOf(options), ...logosOf(await currentOptions(this.settings)), ...(await this.settings.retainedLogos())];
      const applied = { view: await viewOf(options, this.settings, this.products), previous, named };
      const changed = changedBrandOptions(previous, options);
      if (changed.length === 0) return Ok(applied);
      await this.settings.bumpRevision(); // in this unit of work: a concurrent product save conflicts on it
      await this.settings.configureBrand({ options, configuredAt: ctx.now, configuredBy: actor.agentId });
      await this.events.record([eventOf(ORGANIZATION_BRAND_CONFIGURED, { type: 'WidgetAppearanceSettings', id: ctx.tenantId, productId: null }, { options: changed }, ctx)]);
      return Ok(applied);
    });
  }
}

/** ADR-0163 §1: the logo of the organization's brand in one theme, uploaded or removed with the checks and limits of a widget logo. */
export class ChangeOrganizationBrandLogo extends ChangeOrganizationWidgetLogo<OrganizationBrandView> {}

/** The logo of the organization's brand in one theme (a missing dark one is the light one), for the previews of the panel. */
export class GetOrganizationBrandLogo extends GetOrganizationWidgetLogo {
  protected override async logos(): Promise<ResolvedBrand['logo']> {
    return resolveBrand({ product: {}, organization: await currentBrand(this.settings) }).logo;
  }
}
