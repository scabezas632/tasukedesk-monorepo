import type { Option, Result } from '../../shared/kernel/result.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { resolveBrand, resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedBrand, ResolvedWidgetAppearance, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import { ProductNotFoundError, WidgetLogoNotFoundError } from '../domain/product.errors.js';
import type { WidgetLogoImage, WidgetLogoStore } from './ports/widget-logos.js';
import type { OrganizationWidgetAppearanceReader } from './product-widget-appearance.js';

/**
 * What the public read of the widget appearance names in its not found (ADR-0107 §18): never the key it was sent, so the same 404 answers a missing key,
 * a key that is not an id, an unknown or inactive product and a product of a suspended organization.
 */
const UNKNOWN_PRODUCT_KEY = 'for this product-key';

/** The active product a widget's key names: its organization, its canonical id, its current name and its own widget options. */
export interface PublicWidgetProduct {
  readonly tenantId: TenantId;
  readonly productId: string;
  readonly name: string;
  readonly options: WidgetAppearanceOptions;
  /** ADR-0163 §1: its own brand. */
  readonly brand: BrandOptions;
}

/** ADR-0116 §5: the product group a widget's `group-key` names: its organization, its canonical id, its name and its own widget options (never a logo of its own). */
export interface PublicWidgetGroup {
  readonly tenantId: TenantId;
  readonly groupId: string;
  readonly name: string;
  readonly options: WidgetAppearanceOptions;
}

/**
 * Application port: the ACTIVE product a widget's `product-key` names, or the product group its `group-key` names, `None` for anything else. The adapter resolves
 * the tenant of the key through the global directory and stamps it before it reads (ADR-0030 §3), so the organization's options are read in that tenant afterwards.
 */
export interface PublicWidgetAppearanceDirectory {
  productOf(productKey: string): Promise<Option<PublicWidgetProduct>>;
  groupOf(groupKey: string): Promise<Option<PublicWidgetGroup>>;
}

/**
 * The public read: the canonical id of the product or group whose widget asks (its logo URLs carry it), its current name (the logo's alt text, and the header's
 * text without a logo, ADR-0107 §21; customers already see it, and it is no personal data; a group's widget shows the group's, never a product's, ADR-0116 §6)
 * and the appearance it resolves to.
 */
export interface PublicWidgetAppearanceView {
  readonly ownerId: string;
  readonly name: string;
  readonly resolved: ResolvedWidgetAppearance;
  /** ADR-0163 §2: the brand alone, which the public pages wear: what the widget replaced for itself is not in it. */
  readonly brand: ResolvedBrand;
}

/** The look of a product's or a group's widget, and the brand its public pages wear, over the organization's (ADR-0163 §3). */
async function looksOf(own: { readonly options: WidgetAppearanceOptions; readonly brand: BrandOptions }, reader: OrganizationWidgetAppearanceReader): Promise<Pick<PublicWidgetAppearanceView, 'resolved' | 'brand'>> {
  const organization = await reader.organizationOptions();
  const organizationBrand = await reader.organizationBrand();
  return {
    resolved: resolveWidgetAppearance({ product: own.options, productBrand: own.brand, organization, organizationBrand }),
    brand: resolveBrand({ product: own.brand, organization: organizationBrand }),
  };
}

/** A widget key as the request sent it: `undefined` when absent or blank. */
const keyOf = (value: string | undefined): string | undefined => {
  const key = value?.trim();
  return key === undefined || key === '' ? undefined : key;
};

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

  /**
   * ADR-0116 §2, §5: with a `group-key` instead, the group's options over the organization's. A request with both keys, or with neither, is the same not found as
   * a key that names nothing, before anything is read.
   */
  async execute(query: { readonly productKey: string | undefined; readonly groupKey?: string | undefined }): Promise<Result<PublicWidgetAppearanceView, ProductNotFoundError>> {
    const [productKey, groupKey] = [keyOf(query.productKey), keyOf(query.groupKey)];
    if ((productKey === undefined) === (groupKey === undefined)) return Err(new ProductNotFoundError(UNKNOWN_PRODUCT_KEY));
    const found = groupKey === undefined
      ? (await this.products.productOf(productKey as string)).map(({ productId, name, options, brand }) => ({ ownerId: productId, name, options, brand }))
      : (await this.products.groupOf(groupKey)).map(({ groupId, name, options }) => ({ ownerId: groupId, name, options, brand: {} }));
    if (found.isNone()) return Err(new ProductNotFoundError(UNKNOWN_PRODUCT_KEY));
    const { ownerId, name, options, brand } = found.unwrap();
    return Ok({ ownerId, name, ...(await looksOf({ options, brand }, this.organization)) });
  }
}

/**
 * ADR-0107 §21: a logo by its public address (the product and the reference), for an `<img>` on any page: no actor, rate limited per address. Served only while
 * that reference is a logo the product's widget or its public pages show now (its own, or the organization's it inherits, in either theme), so no other bytes of the store are ever
 * reachable. Anything else (an unknown, inactive or suspended product, another reference, a replaced logo) is the same 404.
 */
export class GetPublicWidgetLogo {
  constructor(
    private readonly products: PublicWidgetAppearanceDirectory,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly store: WidgetLogoStore,
  ) {}

  /** `productId` is the id the logo URL carries: a product's, or a product group's (ADR-0116 §5: a group shows the organization's logos). */
  async execute(query: { readonly productId: string; readonly ref: string }): Promise<Result<WidgetLogoImage, WidgetLogoNotFoundError>> {
    const product = await this.products.productOf(query.productId);
    const found = product.isSome() ? product : await this.products.groupOf(query.productId);
    if (found.isNone()) return Err(new WidgetLogoNotFoundError());
    const { tenantId, options, ...owner } = found.unwrap();
    const { resolved, brand } = await looksOf({ options, brand: 'brand' in owner ? owner.brand : {} }, this.organization);
    const current = [resolved.logo.light, resolved.logo.dark, brand.logo.light, brand.logo.dark].find((ref) => ref !== null && ref === query.ref);
    if (current === undefined || current === null) return Err(new WidgetLogoNotFoundError());
    const image = await this.store.open(tenantId, current);
    return image.isSome() ? Ok(image.unwrap()) : Err(new WidgetLogoNotFoundError());
  }
}
