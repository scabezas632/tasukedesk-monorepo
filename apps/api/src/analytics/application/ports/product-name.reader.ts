/** What a report reads to name the products it counts by id, without importing the products domain. */
export interface ProductNameReader {
  /** The name of each product that exists; an id with no product is left out. */
  namesOf(productIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
