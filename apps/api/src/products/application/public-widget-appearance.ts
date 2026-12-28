import type { Option, Result } from '../../shared/kernel/result.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { resolvePublicPages } from '../../shared/kernel/public-page-options.js';
import type { PublicPageOptions, ResolvedPublicPages } from '../../shared/kernel/public-page-options.js';
import { resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedWidgetAppearance, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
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
  /** ADR-0163 §5: its own options of the public pages. */
  readonly publicPages: PublicPageOptions;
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
  /** ADR-0173 §8: the organization itself, which the logo of its status pages names: they are of no product. */
  organizationOf(id: string): Promise<Option<TenantId>>;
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
  /** ADR-0163 §2, §5: what its public pages show: what the widget replaced for itself is not in it. The only one of a group is the portal of its academy, with the look of its widget (ADR-0176 §3). */
  readonly publicPages: ResolvedPublicPages;
}

type OwnLooks = Pick<PublicWidgetProduct, 'options' | 'brand' | 'publicPages'>;

/** The look of a product's or a group's widget, and the one of its public pages, each over the brand and the organization's (ADR-0163 §3). */
async function looksOf(own: OwnLooks, reader: OrganizationWidgetAppearanceReader): Promise<Pick<PublicWidgetAppearanceView, 'resolved' | 'publicPages'>> {
  const organization = await reader.organizationOptions();
  const organizationBrand = await reader.organizationBrand();
  return {
    resolved: resolveWidgetAppearance({ product: own.options, productBrand: own.brand, organization, organizationBrand }),
    publicPages: resolvePublicPages({ product: own.publicPages, productBrand: own.brand, organization: await reader.organizationPublicPages(), organizationBrand }),
  };
}

/** Neither a brand nor public pages of its own (ADR-0163 §3). */
const NO_LOOKS = { brand: {}, publicPages: {} } as const;

/** ADR-0176 §3: a group has no brand, so the page of its portal takes the colours, the corners and the theme of its widget; the rest is the organization's. */
const looksOfGroup = ({ colors, radius, theme }: WidgetAppearanceOptions): Pick<OwnLooks, 'brand' | 'publicPages'> => ({
  brand: {},
  publicPages: { ...(colors !== undefined && { colors }), ...(radius !== undefined && { radius }), ...(theme !== undefined && { theme }) },
});

/** ADR-0173 §8: how the public pages of the organization itself look, those of no product. */
export const organizationPublicPagesOf = async (reader: OrganizationWidgetAppearanceReader): Promise<ResolvedPublicPages> => (await looksOf({ options: {}, ...NO_LOOKS }, reader)).publicPages;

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
      ? (await this.products.productOf(productKey as string)).map(({ productId, name, options, brand, publicPages }) => ({ ownerId: productId, name, options, brand, publicPages }))
      : (await this.products.groupOf(groupKey)).map(({ groupId, name, options }) => ({ ownerId: groupId, name, options, ...looksOfGroup(options) }));
    if (found.isNone()) return Err(new ProductNotFoundError(UNKNOWN_PRODUCT_KEY));
    const { ownerId, name, ...own } = found.unwrap();
    return Ok({ ownerId, name, ...(await looksOf(own, this.organization)) });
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

  /** `productId` is the id the logo URL carries: a product's, a product group's (ADR-0116 §5: a group shows the organization's logos), or the organization's (ADR-0173 §8). */
  async execute(query: { readonly productId: string; readonly ref: string }): Promise<Result<WidgetLogoImage, WidgetLogoNotFoundError>> {
    const found = await this.ownerOf(query.productId);
    if (found === undefined) return Err(new WidgetLogoNotFoundError());
    const { tenantId, ...owner } = found;
    const { resolved, publicPages } = await looksOf({ options: {}, ...NO_LOOKS, ...owner }, this.organization);
    const current = [resolved.logo.light, resolved.logo.dark, publicPages.logo.light, publicPages.logo.dark].find((ref) => ref !== null && ref === query.ref);
    if (current === undefined || current === null) return Err(new WidgetLogoNotFoundError());
    const image = await this.store.open(tenantId, current);
    return image.isSome() ? Ok(image.unwrap()) : Err(new WidgetLogoNotFoundError());
  }

  private async ownerOf(id: string): Promise<({ readonly tenantId: TenantId } & Partial<OwnLooks>) | undefined> {
    const product = await this.products.productOf(id);
    if (product.isSome()) return product.unwrap();
    const group = await this.products.groupOf(id);
    if (group.isSome()) return group.unwrap();
    const organization = await this.products.organizationOf(id);
    return organization.isSome() ? { tenantId: organization.unwrap() } : undefined;
  }
}
