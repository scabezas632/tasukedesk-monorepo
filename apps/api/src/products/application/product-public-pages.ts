import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { resolvePublicPages } from '../../shared/kernel/public-page-options.js';
import type { PublicPageOptions, ResolvedPublicPages } from '../../shared/kernel/public-page-options.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { contrastWarnings } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import type { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import { ConfigureProductLook } from './configure-product-look.js';
import type { ProductReadPolicy } from './product-read.policy.js';
import type { OrganizationWidgetAppearanceReader } from './product-widget-appearance.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from './product-widget-logo.js';

/**
 * What «Páginas públicas» of a product reads (ADR-0163 §4, §5): its own options (empty: it inherits everything), every level below them, so the page can say where an
 * inherited value comes from, what they resolve to, and the resolved pairs below their contrast (ADR-0119: warnings only).
 */
export interface ProductPublicPagesView {
  readonly options: PublicPageOptions;
  readonly organization: PublicPageOptions;
  readonly brand: BrandOptions;
  readonly organizationBrand: BrandOptions;
  readonly resolved: ResolvedPublicPages;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

async function viewOf(product: Product, reader: OrganizationWidgetAppearanceReader): Promise<ProductPublicPagesView> {
  const { publicPages: options, brand } = product;
  const organization = await reader.organizationPublicPages();
  const organizationBrand = await reader.organizationBrand();
  const resolved = resolvePublicPages({ product: options, productBrand: brand, organization, organizationBrand });
  return { options, organization, brand, organizationBrand, resolved, contrastWarnings: contrastWarnings(resolved) };
}

/** The public pages of a product, read by whoever reads its brand: every agent with a role in it and the tenant admin. */
export class GetProductPublicPages {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductPublicPagesView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    return Ok(await viewOf(loaded.unwrap(), this.organization));
  }
}

/** ADR-0163 §4, §5: the PRODUCT_ADMIN replaces the product's own options of its public pages (one left out inherits), with the save of every look. */
export class ConfigureProductPublicPages extends ConfigureProductLook<PublicPageOptions, ProductPublicPagesView> {
  protected currentOf(product: Product): PublicPageOptions {
    return product.publicPages;
  }

  protected configure(product: Product, input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    return product.configurePublicPages(input, ctx);
  }

  protected viewOf(product: Product): Promise<ProductPublicPagesView> {
    return viewOf(product, this.organization);
  }
}

/** ADR-0163 §5: the logo the public pages of the product replace the brand's with, in one theme, with the checks and limits of a widget logo. */
export class ChangeProductPublicPagesLogo extends ChangeProductWidgetLogo<ProductPublicPagesView> {}

/** The logo the public pages of the product resolve to in one theme, for the previews of the panel. */
export class GetProductPublicPagesLogo extends GetProductWidgetLogo {}
