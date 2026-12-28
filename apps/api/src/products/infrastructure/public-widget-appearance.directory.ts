import type { TenantResolver } from '../../shared/infrastructure/tenancy/tenant-resolver.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { PublicWidgetAppearanceDirectory, PublicWidgetGroup, PublicWidgetProduct } from '../application/public-widget-appearance.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';

/**
 * `PublicWidgetAppearanceDirectory` over the products repository, keyed like `CustomerIdentityDirectory` (ADR-0023: until widget keys exist the `product-key`
 * IS the product id). The tenant of the key comes from the global directory and is stamped before the product is read (ADR-0030 §3; stamping the tenant the
 * CORS middleware already stamped is a no-op). A value that is not an id, a key the directory does not know, a suspended organization and an inactive product
 * are all `None`, so the answer never tells which tenants or products exist. A group's `group-key` is the group id the same way (ADR-0116 §2), with its tenant
 * from the directory's group entry.
 */
export class ProductsPublicWidgetAppearanceDirectory implements PublicWidgetAppearanceDirectory {
  constructor(
    private readonly products: ProductRepository,
    private readonly groups: ProductGroupRepository,
    private readonly tenants: Pick<TenantResolver, 'stampFromProduct' | 'stampFromGroup' | 'stampFromPublicLink'>,
  ) {}

  async productOf(productKey: string): Promise<Option<PublicWidgetProduct>> {
    const id = canonicalUuid(productKey);
    if (id === undefined) return None; // never reaches the store, whose BSON conversion would throw on it
    const tenant = await this.tenants.stampFromProduct(id);
    if (tenant.isNone()) return None;
    const found = await this.products.findById(id);
    if (found.isNone() || !found.unwrap().active) return None;
    const product = found.unwrap();
    return Some({ tenantId: tenant.unwrap(), productId: id, name: product.name, options: product.widgetAppearance, brand: product.brand, publicPages: product.publicPages });
  }

  async groupOf(groupKey: string): Promise<Option<PublicWidgetGroup>> {
    const id = canonicalUuid(groupKey);
    if (id === undefined) return None;
    const tenant = await this.tenants.stampFromGroup(id);
    if (tenant.isNone()) return None;
    const found = await this.groups.findById(id);
    if (found.isNone()) return None;
    const group = found.unwrap();
    return Some({ tenantId: tenant.unwrap(), groupId: id, name: group.name, options: group.widgetAppearance });
  }

  async organizationOf(id: string): Promise<Option<TenantId>> {
    const tenantId = canonicalUuid(id);
    return tenantId === undefined ? None : this.tenants.stampFromPublicLink(TenantId(tenantId));
  }
}
