import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { InvalidWidgetAppearanceError, WidgetAppearanceBreaksProductsError, WidgetAppearanceContrastInsufficientError } from '../../products/domain/product.errors.js';
import type { ProductContrastBreak } from '../../products/domain/product.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { contrastViolations, parseWidgetAppearance, resolveWidgetAppearance, sameWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { ResolvedWidgetAppearance, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import type { ProductWidgetAppearances } from './ports/product-widget-appearances.js';
import type { WidgetAppearanceSettings } from './ports/widget-appearance-settings.js';

export const ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED = 'installation.widget-appearance-configured';

/** What the «Apariencia del widget» page of the organization shows (ADR-0107 §22): its options (empty while never saved) and what they resolve to over the defaults. */
export interface OrganizationWidgetAppearanceView {
  readonly options: WidgetAppearanceOptions;
  readonly resolved: ResolvedWidgetAppearance;
}

export interface ConfigureOrganizationWidgetAppearanceCommand {
  readonly actor: ActorRef;
  /** The body as received; parsed here (422 `INVALID_WIDGET_APPEARANCE`). */
  readonly options: unknown;
  readonly correlationId?: string;
}

export type ConfigureOrganizationWidgetAppearanceError = InsufficientRoleError | InvalidWidgetAppearanceError | WidgetAppearanceContrastInsufficientError | WidgetAppearanceBreaksProductsError;

const viewOf = (options: WidgetAppearanceOptions): OrganizationWidgetAppearanceView => ({ options, resolved: resolveWidgetAppearance({ product: {}, organization: options }) });

async function currentOptions(settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>): Promise<WidgetAppearanceOptions> {
  return (await settings.widgetAppearance())?.options ?? {};
}

/** ADR-0107 §22: the organization's widget appearance, read by its administrator (TENANT_ADMIN, golden rule 9 here). Product administrators read it through their product. */
export class GetOrganizationWidgetAppearance {
  constructor(private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<OrganizationWidgetAppearanceView, InsufficientRoleError>> {
    if (query.actor.type !== 'AGENT' || !isTenantAdmin(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(viewOf(await currentOptions(this.settings)));
  }
}

/**
 * ADR-0107 §20, §22: the TENANT_ADMIN replaces the organization's widget options, which every product inherits option by option. The organization alone must
 * reach every contrast over the defaults (422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT`), and so must every product of the organization with its own options
 * over the new ones (422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS`, listing them); otherwise nothing is saved. A change is kept with its instant and author and
 * recorded for the audit trail (`installation.widget-appearance-configured`, no option in it), in one unit of work; options that do not change record nothing.
 * A save bumps the per-tenant appearance revision in that unit of work, which every product save writes too, so the two never both pass on stale reads.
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
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const parsed = parseWidgetAppearance(command.options);
    if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
    const options = parsed.unwrap();
    const view = viewOf(options);
    const own = contrastViolations(view.resolved);
    if (own.length > 0) return Err(new WidgetAppearanceContrastInsufficientError(own));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<OrganizationWidgetAppearanceView, ConfigureOrganizationWidgetAppearanceError>> => {
      const broken = await this.productsBrokenBy(options);
      if (broken.length > 0) return Err(new WidgetAppearanceBreaksProductsError(broken));
      if (sameWidgetAppearance(await currentOptions(this.settings), options)) return Ok(view);
      await this.settings.bumpRevision(); // in this unit of work: a concurrent product save conflicts on it
      await this.settings.configureWidgetAppearance({ options, configuredAt: ctx.now, configuredBy: actor.agentId });
      await this.events.record([eventOf(ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED, { type: 'WidgetAppearanceSettings', id: ctx.tenantId, productId: null }, {}, ctx)]);
      return Ok(view);
    });
  }

  /** Every product whose own options over these organization options miss a contrast, in the order the store answers them. */
  private async productsBrokenBy(organization: WidgetAppearanceOptions): Promise<ProductContrastBreak[]> {
    const rows = await this.products.all();
    return rows.flatMap((row) => {
      const violations = contrastViolations(resolveWidgetAppearance({ product: row.options, organization }));
      return violations.length === 0 ? [] : [{ productId: row.productId, productName: row.productName, violations }];
    });
  }
}
