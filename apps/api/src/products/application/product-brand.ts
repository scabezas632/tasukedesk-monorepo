import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { brandContrastWarnings, resolveBrand } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import type { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import { ConfigureProductLook } from './configure-product-look.js';
import type { ProductReadPolicy } from './product-read.policy.js';
import type { OrganizationWidgetAppearanceReader } from './product-widget-appearance.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from './product-widget-logo.js';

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
  return { options, organization, resolved, contrastWarnings: brandContrastWarnings(resolved) };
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

/** ADR-0163 §1, §4: the PRODUCT_ADMIN replaces the product's own brand (an option left out inherits the organization's), with the save of every look. */
export class ConfigureProductBrand extends ConfigureProductLook<BrandOptions, ProductBrandView> {
  protected currentOf(product: Product): BrandOptions {
    return product.brand;
  }

  protected configure(product: Product, input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    return product.configureBrand(input, ctx);
  }

  protected viewOf(product: Product): Promise<ProductBrandView> {
    return viewOf(product, this.organization);
  }
}

/** ADR-0163 §1: the logo of the product's brand in one theme, uploaded or removed with the checks and limits of a widget logo. */
export class ChangeProductBrandLogo extends ChangeProductWidgetLogo<ProductBrandView> {}

/** The logo the product's brand resolves to in one theme (its own or the organization's), for the previews of the panel. */
export class GetProductBrandLogo extends GetProductWidgetLogo {}
