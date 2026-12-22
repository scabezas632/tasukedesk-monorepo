import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { contrastWarnings, resolveBrand } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';
import type { ConfigureProductWidgetAppearanceCommand, ConfigureProductWidgetAppearanceError, OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from './product-widget-appearance.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from './product-widget-logo.js';
import { keepingLogos } from './widget-logo-change.js';
import type { SavedWidgetLogo } from './widget-logo-change.js';

/**
 * What «Marca» of a product reads (ADR-0163 §1, §3): its own brand (empty: it inherits everything), the organization's, what they resolve to, and the resolved pairs
 * below their contrast (ADR-0119: warnings only). What the widget replaced for itself is not in it.
 */
export interface ProductBrandView {
  readonly options: BrandOptions;
  readonly organization: BrandOptions;
  readonly resolved: ResolvedBrand;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

async function viewOf(product: Product, reader: OrganizationWidgetAppearanceReader): Promise<ProductBrandView> {
  const options = product.brand;
  const organization = await reader.organizationBrand();
  const resolved = resolveBrand({ product: options, organization });
  return { options, organization, resolved, contrastWarnings: contrastWarnings(resolved) };
}

/** The brand of a product, read by whoever reads its widget appearance: every agent with a role in it and the tenant admin. */
export class GetProductBrand {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductBrandView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    return Ok(await viewOf(loaded.unwrap(), this.organization));
  }
}

/**
 * ADR-0163 §1, §4: the PRODUCT_ADMIN replaces the product's own brand (an option left out inherits the organization's). Policy first. Contrast is a recommendation
 * (ADR-0119), options that do not change record nothing, and a save bumps the appearance revision of the organization in the same unit of work, as a save of the
 * widget does. The logos change only through `ChangeProductBrandLogo`: one in the body is ignored and the stored ones are kept.
 */
export class ConfigureProductBrand {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly revision: WidgetAppearanceRevision,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureProductWidgetAppearanceCommand): Promise<Result<ProductBrandView, ConfigureProductWidgetAppearanceError>> {
    const applied = await this.apply(command, (current) => keepingLogos(command.options, current));
    return applied.isErr() ? applied : Ok(applied.unwrap().view);
  }

  /** The save itself, for this body and for a logo change: `next` builds the new brand from the stored one, read in the unit of work. */
  async apply(
    command: { readonly actor: ActorRef; readonly productId: string; readonly correlationId?: string },
    next: (current: BrandOptions) => unknown,
  ): Promise<Result<SavedWidgetLogo<ProductBrandView>, ConfigureProductWidgetAppearanceError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SavedWidgetLogo<ProductBrandView>, ConfigureProductWidgetAppearanceError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const previous = product.brand;
      const configured = product.configureBrand(next(previous), ctx);
      if (configured.isErr()) return configured;
      const applied = { view: await viewOf(product, this.organization), previous, named: product.namedLogos };
      if (product.peekEvents().length === 0) return Ok(applied);
      await this.revision.bump(); // in this unit of work: a concurrent organization save conflicts on it
      const saved = await this.products.save(product);
      return saved.isErr() ? saved : Ok(applied);
    });
  }
}

/** ADR-0163 §1: the logo of the product's brand in one theme, uploaded or removed with the checks and limits of a widget logo. */
export class ChangeProductBrandLogo extends ChangeProductWidgetLogo<ProductBrandView> {}

/** The logo the product's brand resolves to in one theme (its own or the organization's), for the previews of the panel. */
export class GetProductBrandLogo extends GetProductWidgetLogo {}
