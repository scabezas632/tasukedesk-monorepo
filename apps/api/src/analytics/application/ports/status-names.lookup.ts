/**
 * What the ticket view asks of `products` for the names of statuses (ADR-0114 §6): the current name of every status of a product, archived ones included, by
 * id. The view carries names because a reader of a moved ticket's origin cannot read the origin product's catalog. Names are admin text, never personal data.
 */
export interface StatusNamesLookup {
  /** Empty for a product without a catalog or an id that is not a product. */
  namesOf(productId: string): Promise<ReadonlyMap<string, string>>;
}
