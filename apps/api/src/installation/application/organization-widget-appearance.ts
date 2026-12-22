import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { InvalidWidgetAppearanceError } from '../../products/domain/product.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { contrastWarnings, logosOf, parseWidgetAppearance, resolveWidgetAppearance, sameWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { PublicPageOptions } from '../../shared/kernel/public-page-options.js';
import type { BrandOptions, ResolvedWidgetAppearance, WidgetAppearanceOptions, WidgetContrastWarning, WidgetLogoRef } from '../../shared/kernel/widget-appearance.js';
import { keepingLogos } from '../../products/application/widget-logo-change.js';
import type { SavedWidgetLogo } from '../../products/application/widget-logo-change.js';
import type { ProductWidgetAppearances } from './ports/product-widget-appearances.js';
import type { WidgetAppearanceSettings } from './ports/widget-appearance-settings.js';

export const ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED = 'installation.widget-appearance-configured';

/** One product or product group that inherits from the organization (ADR-0119 §4) and resolves to pairs below their contrast: its id, its name (configuration, not personal data) and its warnings. */
export interface ProductContrastWarnings {
  readonly productId: string;
  readonly productName: string;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

/**
 * What the «Apariencia del widget» page of the organization shows (ADR-0107 §22, ADR-0119): its options (empty while never saved), what they resolve to over the
 * defaults, the pairs of that appearance below their contrast, and every product or group whose own options over these leave pairs below their contrast. Warnings
 * only: none of them ever refuses a save.
 */
export interface OrganizationWidgetAppearanceView {
  readonly options: WidgetAppearanceOptions;
  /** ADR-0163 §3: the organization's brand, which its options win over. */
  readonly brand: BrandOptions;
  readonly resolved: ResolvedWidgetAppearance;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
  readonly productContrastWarnings: readonly ProductContrastWarnings[];
}

export interface ConfigureOrganizationWidgetAppearanceCommand {
  readonly actor: ActorRef;
  /** The body as received; parsed here (422 `INVALID_WIDGET_APPEARANCE`). */
  readonly options: unknown;
  readonly correlationId?: string;
}

/** A save of the organization's options: the view as it is now and the options it replaced (whose logos the caller may delete once this committed). */
export type AppliedOrganizationWidgetAppearance = SavedWidgetLogo<OrganizationWidgetAppearanceView>;

export type ConfigureOrganizationWidgetAppearanceError = InsufficientRoleError | InvalidWidgetAppearanceError;

/** Every product and group whose own options over these organization options miss a contrast, in the order the store answers them. */
export async function productContrastWarnings(products: ProductWidgetAppearances, organization: WidgetAppearanceOptions, organizationBrand: BrandOptions): Promise<ProductContrastWarnings[]> {
  const rows = await products.all();
  return rows.flatMap((row) => {
    const warnings = contrastWarnings(resolveWidgetAppearance({ product: row.options, organization, organizationBrand }));
    return warnings.length === 0 ? [] : [{ productId: row.productId, productName: row.productName, contrastWarnings: warnings }];
  });
}

async function viewOf(options: WidgetAppearanceOptions, brand: BrandOptions, products: ProductWidgetAppearances): Promise<OrganizationWidgetAppearanceView> {
  const resolved = resolveWidgetAppearance({ product: {}, organization: options, organizationBrand: brand });
  return { options, brand, resolved, contrastWarnings: contrastWarnings(resolved), productContrastWarnings: await productContrastWarnings(products, options, brand) };
}

export async function currentOptions(settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>): Promise<WidgetAppearanceOptions> {
  return (await settings.widgetAppearance())?.options ?? {};
}

export async function currentPublicPages(settings: Pick<WidgetAppearanceSettings, 'publicPages'>): Promise<PublicPageOptions> {
  return (await settings.publicPages())?.options ?? {};
}

/** Every logo the organization names once one of its levels is `next`, in any level and in the appearance of before the brand: a file is deleted only when none does (ADR-0163). */
export async function namedLogos(settings: WidgetAppearanceSettings, next: { readonly widget?: BrandOptions; readonly brand?: BrandOptions; readonly publicPages?: BrandOptions }): Promise<WidgetLogoRef[]> {
  const levels = [next.widget ?? (await currentOptions(settings)), next.brand ?? (await currentBrand(settings)), next.publicPages ?? (await currentPublicPages(settings))];
  return [...levels.flatMap(logosOf), ...(await settings.retainedLogos())];
}

export async function currentBrand(settings: Pick<WidgetAppearanceSettings, 'brand'>): Promise<BrandOptions> {
  return (await settings.brand())?.options ?? {};
}

/**
 * ADR-0107 §22: the organization's widget appearance, read by its administrator (TENANT_ADMIN, golden rule 9 here). Product administrators read it through their
 * product. With the contrast warnings of ADR-0119, its own and those of the inheriting products and groups, so the page shows them on load.
 */
export class GetOrganizationWidgetAppearance {
  constructor(
    private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance' | 'brand'>,
    private readonly products: ProductWidgetAppearances,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<OrganizationWidgetAppearanceView, InsufficientRoleError>> {
    if (query.actor.type !== 'AGENT' || !isTenantAdmin(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(await currentOptions(this.settings), await currentBrand(this.settings), this.products));
  }
}

/**
 * ADR-0107 §20, §22 with ADR-0119: the TENANT_ADMIN replaces the organization's widget options, which every product inherits option by option. The pairs of the
 * organization over the defaults below their contrast, and every product or group left below its contrast with its own options over the new ones, come back as
 * warnings in the view: a recommendation, never a refusal. A change is kept with its instant and author and
 * recorded for the audit trail (`installation.widget-appearance-configured`, no option in it), in one unit of work; options that do not change record nothing.
 * A save bumps the per-tenant appearance revision in that unit of work, which every product save writes too, so the two never both pass on stale reads.
 * The logos (§21) are kept as stored: they change only through `ChangeOrganizationWidgetLogo`, which saves through `apply`.
 */
export class ConfigureOrganizationWidgetAppearance {
  constructor(
    private readonly settings: WidgetAppearanceSettings,
    private readonly products: ProductWidgetAppearances,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureOrganizationWidgetAppearanceCommand): Promise<Result<OrganizationWidgetAppearanceView, ConfigureOrganizationWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /**
   * The save itself, for this body and for a logo change (ADR-0107 §21: logos change only through their upload and removal, so a `logo` in the body is ignored and
   * the stored ones are kept). `next` builds the new options from the stored ones, read in the unit of work. Policy, contrast, audit and revision as `execute` says.
   */
  async apply(
    command: { readonly actor: ActorRef; readonly correlationId?: string },
    next: (current: WidgetAppearanceOptions) => unknown,
  ): Promise<Result<AppliedOrganizationWidgetAppearance, ConfigureOrganizationWidgetAppearanceError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<AppliedOrganizationWidgetAppearance, ConfigureOrganizationWidgetAppearanceError>> => {
      const previous = await currentOptions(this.settings);
      const parsed = parseWidgetAppearance(next(previous));
      if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
      const options = parsed.unwrap();
      const brand = await currentBrand(this.settings);
      const named = await namedLogos(this.settings, { widget: options });
      const view = await viewOf(options, brand, this.products);
      if (sameWidgetAppearance(previous, options)) return Ok({ view, previous, named });
      await this.settings.bumpRevision(); // in this unit of work: a concurrent product save conflicts on it
      await this.settings.configureWidgetAppearance({ options, configuredAt: ctx.now, configuredBy: actor.agentId });
      await this.events.record([eventOf(ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED, { type: 'WidgetAppearanceSettings', id: ctx.tenantId, productId: null }, {}, ctx)]);
      return Ok({ view, previous, named });
    });
  }
}
