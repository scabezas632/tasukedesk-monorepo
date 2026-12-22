import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { PublicPageOptions } from '../../shared/kernel/public-page-options.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { contrastWarnings, resolveWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { BrandOptions, ResolvedWidgetAppearance, WidgetAppearanceOptions, WidgetContrastWarning } from '../../shared/kernel/widget-appearance.js';
import type {
  CustomerIssuerTakenError,
  InvalidWidgetAppearanceError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
} from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import { ConfigureProductLook } from './configure-product-look.js';
import type { ProductReadPolicy } from './product-read.policy.js';

/**
 * Application port: the organization's level of the widget appearance (ADR-0107 §22), which every product inherits option by option. Owned by installation;
 * empty while the organization never saved it, so its products inherit the Tasuke defaults.
 */
export interface OrganizationWidgetAppearanceReader {
  organizationOptions(): Promise<WidgetAppearanceOptions>;
  /** ADR-0163 §1: its brand, empty while never saved. */
  organizationBrand(): Promise<BrandOptions>;
  /** ADR-0163 §5: its options of the public pages, empty while never saved. */
  organizationPublicPages(): Promise<PublicPageOptions>;
}

/**
 * Application port: the per-tenant revision of the widget appearance (ADR-0107 §22), one document of the organization that every save of either level writes
 * in its own unit of work. The organization's save reports the contrast of every product and a product's save reports it over the organization, on different
 * documents: writing this one too makes two concurrent saves conflict, so one of them runs again on fresh reads and the warnings it answers are not stale.
 */
export interface WidgetAppearanceRevision {
  bump(): Promise<void>;
}

/**
 * What the panel reads (ADR-0107 §22): the product's own options (empty: it inherits everything), the organization's, the appearance they resolve to, and the
 * resolved pairs below their contrast (ADR-0119: warnings, empty when every pair passes; the save happened anyway).
 */
export interface ProductWidgetAppearanceView {
  readonly options: WidgetAppearanceOptions;
  readonly organization: WidgetAppearanceOptions;
  /** ADR-0163 §3: the brand of each level, so the page can say where an inherited value comes from. */
  readonly brand: BrandOptions;
  readonly organizationBrand: BrandOptions;
  readonly resolved: ResolvedWidgetAppearance;
  readonly contrastWarnings: readonly WidgetContrastWarning[];
}

export interface ConfigureProductWidgetAppearanceCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  /** The body as received; the product parses it (422 `INVALID_WIDGET_APPEARANCE`). */
  readonly options: unknown;
  readonly correlationId?: string;
}

export type ConfigureProductWidgetAppearanceError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | InvalidWidgetAppearanceError
  | ConcurrencyError
  | ProductPrefixTakenError
  | CustomerIssuerTakenError;

async function viewOf(product: Pick<Product, 'widgetAppearance' | 'brand'>, reader: OrganizationWidgetAppearanceReader): Promise<ProductWidgetAppearanceView> {
  const { widgetAppearance: options, brand } = product;
  const organization = await reader.organizationOptions();
  const organizationBrand = await reader.organizationBrand();
  const resolved = resolveWidgetAppearance({ product: options, productBrand: brand, organization, organizationBrand });
  return { options, organization, brand, organizationBrand, resolved, contrastWarnings: contrastWarnings(resolved) };
}

/** The widget appearance of a product, read by every agent with a role in it and the tenant admin (ADR-0107 §17: the same readers as the rest of the product). */
export class GetProductWidgetAppearance {
  constructor(
    private readonly products: ProductRepository,
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<ProductWidgetAppearanceView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    return Ok(await viewOf(loaded.unwrap(), this.organization));
  }
}

/**
 * ADR-0107 §17, §20, §22 with ADR-0119: the PRODUCT_ADMIN of the product replaces its own widget options (an option left out inherits), resolved over its brand and the
 * organization's (ADR-0163 §3). The save is the one of every look (`ConfigureProductLook`).
 */
export class ConfigureProductWidgetAppearance extends ConfigureProductLook<WidgetAppearanceOptions, ProductWidgetAppearanceView> {
  protected currentOf(product: Product): WidgetAppearanceOptions {
    return product.widgetAppearance;
  }

  protected configure(product: Product, input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    return product.configureWidgetAppearance(input, ctx);
  }

  protected viewOf(product: Product): Promise<ProductWidgetAppearanceView> {
    return viewOf(product, this.organization);
  }
}
