import type { Option, Result } from '../../shared/kernel/result.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import { resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { ResolvedWidgetAppearance, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { OrganizationWidgetAppearanceReader } from './product-widget-appearance.js';

/**
 * What the public read of the widget appearance names in its not found (ADR-0107 §18): never the key it was sent, so the same 404 answers a missing key,
 * a key that is not an id, an unknown or inactive product and a product of a suspended organization.
 */
const UNKNOWN_PRODUCT_KEY = 'for this product-key';

/**
 * Application port: the own widget options of the ACTIVE product a widget's `product-key` names, `None` for anything else. The adapter resolves the tenant
 * of the key through the global directory and stamps it before it reads (ADR-0030 §3), so the organization's options are read in that tenant afterwards.
 */
export interface PublicWidgetAppearanceDirectory {
  ownOptionsOf(productKey: string): Promise<Option<WidgetAppearanceOptions>>;
}

/**
 * ADR-0107 §18, §22: the appearance a widget paints before anyone signs in, read by its `product-key`. It is not secret and carries no personal data, so no
 * actor: the route is public, rate limited per address and answered across origins only to the product's allowed ones (ADR-0044). Resolved product over
 * organization over the Tasuke defaults; the widget never learns about organizations.
 */
export class GetPublicWidgetAppearance {
  constructor(
    private readonly products: PublicWidgetAppearanceDirectory,
    private readonly organization: OrganizationWidgetAppearanceReader,
  ) {}

  async execute(query: { readonly productKey: string | undefined }): Promise<Result<ResolvedWidgetAppearance, ProductNotFoundError>> {
    const key = query.productKey?.trim();
    if (key === undefined || key === '') return Err(new ProductNotFoundError(UNKNOWN_PRODUCT_KEY));
    const found = await this.products.ownOptionsOf(key);
    if (found.isNone()) return Err(new ProductNotFoundError(UNKNOWN_PRODUCT_KEY));
    return Ok(resolveWidgetAppearance({ product: found.unwrap(), organization: await this.organization.organizationOptions() }));
  }
}
