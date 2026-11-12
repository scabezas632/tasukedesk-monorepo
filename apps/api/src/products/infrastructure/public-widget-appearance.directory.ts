import type { TenantResolver } from '../../shared/infrastructure/tenancy/tenant-resolver.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { PublicWidgetAppearanceDirectory, PublicWidgetProduct } from '../application/public-widget-appearance.js';
import type { ProductRepository } from '../domain/product.repository.js';

/**
 * `PublicWidgetAppearanceDirectory` over the products repository, keyed like `CustomerIdentityDirectory` (ADR-0023: until widget keys exist the `product-key`
 * IS the product id). The tenant of the key comes from the global directory and is stamped before the product is read (ADR-0030 §3; stamping the tenant the
 * CORS middleware already stamped is a no-op). A value that is not an id, a key the directory does not know, a suspended organization and an inactive product
 * are all `None`, so the answer never tells which tenants or products exist.
 */
export class ProductsPublicWidgetAppearanceDirectory implements PublicWidgetAppearanceDirectory {
  constructor(
    private readonly products: ProductRepository,
    private readonly tenants: Pick<TenantResolver, 'stampFromProduct'>,
  ) {}

  async productOf(productKey: string): Promise<Option<PublicWidgetProduct>> {
    const id = canonicalUuid(productKey);
    if (id === undefined) return None; // never reaches the store, whose BSON conversion would throw on it
    const tenant = await this.tenants.stampFromProduct(id);
    if (tenant.isNone()) return None;
    const found = await this.products.findById(id);
    if (found.isNone() || !found.unwrap().active) return None;
    const product = found.unwrap();
    return Some({ tenantId: tenant.unwrap(), productId: id, name: product.name, options: product.widgetAppearance });
  }
}
