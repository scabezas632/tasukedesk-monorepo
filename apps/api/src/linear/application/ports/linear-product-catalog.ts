/**
 * What the Linear context asks of the products context (ADR-0124 §1, §6): whether a product exists in the organization, and the ids of its active statuses,
 * which the status tables of its link may name. Implemented over the products context's stores; the Linear context never imports their internals.
 */
export interface LinearProductCatalog {
  productExists(productId: string): Promise<boolean>;
  /** The ids of the product's ACTIVE statuses (an archived status takes no ticket); none for a product without a catalog. */
  activeStatusIdsOf(productId: string): Promise<readonly string[]>;
}
