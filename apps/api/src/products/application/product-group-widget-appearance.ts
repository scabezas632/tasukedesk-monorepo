import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { contrastWarnings, logosOf, resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedWidgetAppearance, WidgetAppearanceOptions, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import type { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductGroupNotFoundError } from '../domain/product-group.errors.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import { loadGroup } from './product-group-administration.js';
import type { ProductGroupAdministrationPolicy, ProductGroupSaveError } from './product-group-administration.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from './product-widget-appearance.js';
import { keepingLogos } from './widget-logo-change.js';
import type { SavedWidgetLogo } from './widget-logo-change.js';

/**
 * What the panel reads (ADR-0116 §5): the group's own options (empty: it inherits everything), the organization's, the appearance they resolve to, and the resolved
 * pairs below their contrast (ADR-0119: warnings, never a refusal).
 */
export interface ProductGroupWidgetAppearanceView {
  readonly options: WidgetAppearanceOptions;
  readonly organization: WidgetAppearanceOptions;
  /** ADR-0163 §3: the organization's brand, which its options win over. A group has none of its own. */
  readonly organizationBrand: BrandOptions;
  readonly resolved: ResolvedWidgetAppearance;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

/** A group inherits from the organization exactly as a product does (ADR-0107 §22): the group's options take the product level of the resolution. */
async function viewOf(options: WidgetAppearanceOptions, reader: OrganizationWidgetAppearanceReader): Promise<ProductGroupWidgetAppearanceView> {
  const organization = await reader.organizationOptions();
  const organizationBrand = await reader.organizationBrand();
  const resolved = resolveWidgetAppearance({ product: options, organization, organizationBrand });
  return { options, organization, organizationBrand, resolved, contrastWarnings: contrastWarnings(resolved) };
}

/** The widget appearance of a group, for its TENANT_ADMIN (ADR-0116 §1, §5). */
export class GetProductGroupWidgetAppearance {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly policy: ProductGroupAdministrationPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly groupId: string }): Promise<Result<ProductGroupWidgetAppearanceView, ProductAdministrationNotAllowedError | ProductGroupNotFoundError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const loaded = await loadGroup(this.groups, query.groupId);
    if (loaded.isErr()) return loaded;
    return Ok(await viewOf(loaded.unwrap().widgetAppearance, this.organization));
  }
}

export interface ConfigureProductGroupWidgetAppearanceCommand {
  readonly actor: ActorRef;
  readonly groupId: string;
  /** The body as received; the group parses it (422 `INVALID_WIDGET_APPEARANCE`). */
  readonly options: unknown;
  readonly correlationId?: string;
}

export type ConfigureProductGroupWidgetAppearanceError =
  | ProductAdministrationNotAllowedError
  | ProductGroupNotFoundError
  | InvalidWidgetAppearanceError
  | ProductGroupSaveError;

/**
 * ADR-0116 §5 with ADR-0107 §20, §22 and ADR-0119: the TENANT_ADMIN replaces the group's own widget options (an option left out inherits from the organization). The
 * pairs of the group resolved over the organization over the defaults that miss their contrast come back as warnings in the view, never a refusal. A save bumps the
 * organization's appearance revision in the same unit of work, as a product's does, so it serializes with a concurrent organization save. Options that do not change
 * record nothing. A `logo` in the body is ignored and the stored one kept (§21: logos change only through their own upload).
 */
export class ConfigureProductGroupWidgetAppearance {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly revision: WidgetAppearanceRevision,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureProductGroupWidgetAppearanceCommand): Promise<Result<ProductGroupWidgetAppearanceView, ConfigureProductGroupWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /**
   * The save itself, for this body and for a logo change (ADR-0107 §21): `next` builds the new options from the stored ones, read in the unit of work (a retried
   * transaction builds them again from fresh reads). Policy, contrast, event and revision exactly as `execute` says; answers the view and the options it replaced.
   */
  async apply(
    command: { readonly actor: ActorRef; readonly groupId: string; readonly correlationId?: string },
    next: (current: WidgetAppearanceOptions) => unknown,
  ): Promise<Result<SavedWidgetLogo<ProductGroupWidgetAppearanceView>, ConfigureProductGroupWidgetAppearanceError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SavedWidgetLogo<ProductGroupWidgetAppearanceView>, Exclude<ConfigureProductGroupWidgetAppearanceError, ProductAdministrationNotAllowedError>>> => {
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const previous = group.widgetAppearance;
      const configured = group.configureWidgetAppearance(next(previous), ctx);
      if (configured.isErr()) return configured;
      const view = await viewOf(group.widgetAppearance, this.organization);
      if (group.peekEvents().length === 0) return Ok({ view, previous, named: logosOf(group.widgetAppearance) });
      await this.revision.bump(); // in this unit of work: a concurrent organization save conflicts on it
      const saved = await this.groups.save(group);
      return saved.isErr() ? saved : Ok({ view, previous, named: logosOf(group.widgetAppearance) });
    });
  }
}
