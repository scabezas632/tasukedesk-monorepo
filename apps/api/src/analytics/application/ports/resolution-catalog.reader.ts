/** The names a product gives to its tags and topics, by id, archived ones included (ADR-0165). A product without them answers an empty map. */
export interface ResolutionCatalogReader {
  tagNamesOf(productId: string): Promise<ReadonlyMap<string, string>>;
  topicNamesOf(productId: string): Promise<ReadonlyMap<string, string>>;
}
