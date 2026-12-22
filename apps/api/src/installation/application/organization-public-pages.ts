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
import { changedPublicPageOptions, parsePublicPageOptions, resolvePublicPages } from '../../shared/kernel/public-page-options.js';
import type { PublicPageOptions, ResolvedPublicPages } from '../../shared/kernel/public-page-options.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { contrastWarnings } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import { ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo } from './organization-widget-appearance-logo.js';
import { currentBrand, currentPublicPages, namedLogos } from './organization-widget-appearance.js';
import type { ConfigureOrganizationWidgetAppearanceCommand, ConfigureOrganizationWidgetAppearanceError } from './organization-widget-appearance.js';
import type { WidgetAppearanceSettings } from './ports/widget-appearance-settings.js';

export const ORGANIZATION_PUBLIC_PAGES_CONFIGURED = 'installation.public-pages-configured';

/**
 * What «Páginas públicas» of the organization shows (ADR-0163 §4, §5): its options (empty while never saved), its brand below them, what they resolve to over the
 * defaults, and the pairs of it below their contrast. Warnings only: none ever refuses a save (ADR-0119).
 */
export interface OrganizationPublicPagesView {
  readonly options: PublicPageOptions;
  readonly brand: BrandOptions;
  readonly resolved: ResolvedPublicPages;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

function viewOf(options: PublicPageOptions, brand: BrandOptions): OrganizationPublicPagesView {
  const resolved = resolvePublicPages({ product: {}, organization: options, organizationBrand: brand });
  return { options, brand, resolved, contrastWarnings: contrastWarnings(resolved) };
}

/** ADR-0163 §4: the organization's public pages, read by its administrator (TENANT_ADMIN). Product administrators read them through their product. */
export class GetOrganizationPublicPages {
  constructor(private readonly settings: Pick<WidgetAppearanceSettings, 'publicPages' | 'brand'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<OrganizationPublicPagesView, InsufficientRoleError>> {
    if (query.actor.type !== 'AGENT' || !isTenantAdmin(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(viewOf(await currentPublicPages(this.settings), await currentBrand(this.settings)));
  }
}

/**
 * ADR-0163 §4, §5: the TENANT_ADMIN replaces the organization's options of the public pages, which every product inherits option by option. Kept with its instant and
 * author and recorded for the audit trail with the names of the options that changed, never a text, in one unit of work with the appearance revision, as a save of the
 * brand is. Options that do not change record nothing. The logos change only through `ChangeOrganizationPublicPagesLogo`.
 */
export class ConfigureOrganizationPublicPages {
  constructor(
    private readonly settings: WidgetAppearanceSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureOrganizationWidgetAppearanceCommand): Promise<Result<OrganizationPublicPagesView, ConfigureOrganizationWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /** The save itself, for this body and for a logo change: `next` builds the new options from the stored ones, read in the unit of work. */
  async apply(
    command: { readonly actor: ActorRef; readonly correlationId?: string },
    next: (current: PublicPageOptions) => unknown,
  ): Promise<Result<SavedWidgetLogo<OrganizationPublicPagesView>, ConfigureOrganizationWidgetAppearanceError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SavedWidgetLogo<OrganizationPublicPagesView>, ConfigureOrganizationWidgetAppearanceError>> => {
      const previous = await currentPublicPages(this.settings);
      const parsed = parsePublicPageOptions(next(previous));
      if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
      const options = parsed.unwrap();
      const applied = { view: viewOf(options, await currentBrand(this.settings)), previous, named: await namedLogos(this.settings, { publicPages: options }) };
      const changed = changedPublicPageOptions(previous, options);
      if (changed.length === 0) return Ok(applied);
      await this.settings.bumpRevision(); // in this unit of work: a concurrent product save conflicts on it
      await this.settings.configurePublicPages({ options, configuredAt: ctx.now, configuredBy: actor.agentId });
      await this.events.record([eventOf(ORGANIZATION_PUBLIC_PAGES_CONFIGURED, { type: 'WidgetAppearanceSettings', id: ctx.tenantId, productId: null }, { options: changed }, ctx)]);
      return Ok(applied);
    });
  }
}

/** ADR-0163 §5: the logo the organization's public pages replace the brand's with, in one theme, with the checks and limits of a widget logo. */
export class ChangeOrganizationPublicPagesLogo extends ChangeOrganizationWidgetLogo<OrganizationPublicPagesView> {}

/** The logo the organization's public pages show in one theme: their own, or the brand's. */
export class GetOrganizationPublicPagesLogo extends GetOrganizationWidgetLogo {
  protected override async logos(): Promise<ResolvedBrand['logo']> {
    return viewOf(await currentPublicPages(this.settings), await currentBrand(this.settings)).resolved.logo;
  }
}
