/**
 * Whether a product exists. Products live in the products context, which implements this port (`ProductExistenceDirectory`);
 * identity never imports its domain or storage. `CreateApiKey` asks it so that a key is never issued for a product that
 * does not exist.
 */
export interface ProductExistenceQuery {
  exists(productId: string): Promise<boolean>;
}
