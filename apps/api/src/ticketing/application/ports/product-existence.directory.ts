/**
 * Whether a product exists in the organization of the context, whatever its state (ADR-0095 §2: a destination that is not a product of the organization is
 * "not found", one that exists and takes no tickets is refused as such). The products context implements it (`ProductExistenceDirectory`, the same question
 * identity asks); ticketing never imports its domain. A value that is not an id is no product.
 */
export interface ProductExistenceDirectory {
  exists(productId: string): Promise<boolean>;
}
