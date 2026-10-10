import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { CustomerIdentityConfig } from './customer-token.verifier.js';

/** A product a widget named, and how it verifies its customers, if it ever said. */
export interface ProductCustomerIdentity {
  /** The tenant the product belongs to (ADR-0030 §3), which the request was resolved to: the customer's actor carries it. */
  readonly tenantId: TenantId;
  readonly productId: string;
  /** `null`: the product exists but no PRODUCT_ADMIN configured its customer identity, so no token can be valid for it. */
  readonly config: CustomerIdentityConfig | null;
}

/**
 * What the contacts context asks of the products context to authenticate a customer (ADR-0023): which product the widget's
 * `product-key` names and how that product proves who its customers are. The products context implements it; this one never
 * imports its domain. `None` for a key that names no product.
 */
export interface CustomerIdentityLookup {
  findByProductKey(productKey: string): Promise<Option<ProductCustomerIdentity>>;
  /**
   * ADR-0044: whether ANY active product allows this browser origin. The preflight of a browser does not send the `product-key`, so it can only be answered for the union
   * of the products; the request that follows is checked against its own product. Text that is not an allowed kind of origin is `false`.
   */
  isOriginAllowedByAnyProduct(origin: string): Promise<boolean>;
}
