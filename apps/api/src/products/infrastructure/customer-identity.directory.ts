import type { CustomerIdentityLookup, GroupCustomerIdentity, ProductCustomerIdentity } from '../../contacts/application/ports/customer-identity.lookup.js';
import type { TenantResolver } from '../../shared/infrastructure/tenancy/tenant-resolver.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { GroupOriginDirectory, OriginDirectory } from '../../shared/infrastructure/directory/global-directory.js';
import { parseOrigin } from '../domain/customer-identity.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';

/** ADR-0116 §2: what the directory reads to answer a group's widget: the groups, their origins in the global directory and the tenant of a group key. */
export interface GroupIdentitySources {
  readonly groups: Pick<ProductGroupRepository, 'findById'>;
  readonly origins: GroupOriginDirectory;
  readonly tenants: Pick<TenantResolver, 'stampFromGroup'>;
}

/**
 * Adapter of the contacts context's `CustomerIdentityLookup` over the products and product groups repositories (ADR-0023, ADR-0116 §2).
 *
 * The widget names its product with `product-key`. Widget keys belong to the intake sources of a later slice; until then the
 * key IS the id of the product. An id is not a secret and opens nothing: a request is authenticated by a token signed with
 * THAT product's keys and carrying THAT product's issuer, which nobody else can produce. When widget keys arrive only this
 * adapter changes.
 *
 * An inactive product is `None`, like one that does not exist: it takes no tickets (ADR-0020), so the guard must not go on
 * creating and updating contacts for it, and its customers learn nothing from the difference (the guard answers the same 401).
 */
export class CustomerIdentityDirectory implements CustomerIdentityLookup {
  constructor(
    private readonly products: ProductRepository,
    /** ADR-0044, ADR-0030 §3: the preflight names no product nor tenant; the global directory answers it for every active product, a yes or a no. */
    private readonly origins: OriginDirectory,
    /** ADR-0030 §3: the tenant of a product key comes from the global directory, stamped before the product is read. */
    private readonly tenants: Pick<TenantResolver, 'stampFromProduct'>,
    private readonly groupSources: GroupIdentitySources,
  ) {}

  async isOriginAllowedByAnyProduct(origin: string): Promise<boolean> {
    const normalized = parseOrigin(origin); // the form a product keeps; `null`, a wildcard or a page with a path never matches anything
    return normalized === undefined ? false : this.origins.anyActiveProductAllows(normalized);
  }

  async findByProductKey(productKey: string): Promise<Option<ProductCustomerIdentity>> {
    const id = canonicalUuid(productKey); // any spelling of a valid id finds the product...
    if (id === undefined) return None; // ...and a value that is not an id never reaches the store, whose BSON conversion would throw on it
    // ADR-0030 §3: a customer request belongs to the tenant of its product key, resolved through the global directory and stamped before the product
    // is read (the CORS middleware asks this before any guard; the guard then reuses the answer, tenant included). A key the directory does not know
    // is no product: nothing is read, and the guard answers its generic 401.
    const tenant = await this.tenants.stampFromProduct(id);
    if (tenant.isNone()) return None;
    const found = await this.products.findById(id);
    if (found.isNone() || !found.unwrap().active) return None;
    const product = found.unwrap();
    const identity = product.customerIdentity;
    return Some({ tenantId: tenant.unwrap(), productId: product.id, config: identity === null ? null : { owner: { productId: product.id }, ...identity } });
  }

  async isOriginAllowedByAnyGroup(origin: string): Promise<boolean> {
    const normalized = parseOrigin(origin);
    return normalized === undefined ? false : this.groupSources.origins.anyGroupAllows(normalized);
  }

  /**
   * ADR-0116 §2: as a product key, the group key IS the id of the group, and its tenant comes from the global directory, stamped before the group is read. A group has no
   * active flag: it exists or it does not (its members' activity decides what it offers, not whether its customers are who they say).
   */
  async findByGroupKey(groupKey: string): Promise<Option<GroupCustomerIdentity>> {
    const id = canonicalUuid(groupKey);
    if (id === undefined) return None;
    const tenant = await this.groupSources.tenants.stampFromGroup(id);
    if (tenant.isNone()) return None;
    const found = await this.groupSources.groups.findById(id);
    if (found.isNone()) return None;
    const group = found.unwrap();
    const identity = group.customerIdentity;
    return Some({ tenantId: tenant.unwrap(), groupId: group.id, config: identity === null ? null : { owner: { groupId: group.id }, ...identity } });
  }
}
